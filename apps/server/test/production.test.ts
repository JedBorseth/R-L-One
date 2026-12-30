import { expect, layer } from "@effect/vitest";
import { type IsoDate, innerSleeveOf, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { docketTypeOf } from "../src/production/JobSheetRepo.ts";
import { JOB_BOARD_JSON } from "../src/production/jobBoardSql.ts";
import { WORKS_ORDER_JOINS } from "../src/production/rows.ts";
import { StockLedger } from "../src/shared/index.ts";
import { partFigures } from "../src/stock/figures.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

/**
 * A stock works order for 1000 of a finished part routed over two fresh machines, due on
 * Thursday 2033-03-03. New jobs are planned on their suggested days (m2 a working day before
 * the due date, m1 the day before that); the planner moves m1 to the due date and m2 to Friday.
 */
const stockJob = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(ProductionRpcs);
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const created = yield* client.createStockWorksOrder({
    partId,
    quantity: 1000,
    dueOn: day("2033-03-03"),
    jobNotes: "Test job",
  });
  expect(created.operations.map((o) => o.plannedOn)).toEqual(["2033-03-01", "2033-03-02"]);
  const [first, second] = created.operations;
  yield* client.planOperation({ operationId: first!.id, plannedOn: day("2033-03-03") });
  yield* client.planOperation({ operationId: second!.id, plannedOn: day("2033-03-04") });
  const job = yield* client.getWorksOrder({ woNo: created.woNo });
  const op = (code: string) => job.operations.find((o) => o.machineCode === code)!;
  const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
  return { client, customerCode, m1, m2, partId, spec, job, op, operatorCode };
});

layer(testLayer(ProductionHandlers))("production RPCs", (it) => {
  it.effect("creates a stock job with the item route and lists it", () =>
    Effect.gen(function* () {
      const { client, customerCode, m1, m2, job } = yield* stockJob;
      expect(job.salesOrderLineId).toBeNull();
      expect(job.customerCode).toBe(customerCode);
      expect(job.status).toBe("open");
      expect(job.jobNotes).toBe("Test job");
      expect(job.nextMachineCode).toBe(m1);
      // Stock jobs have their own 7-digit series.
      expect(job.woNo).toBeGreaterThanOrEqual(10_001);
      expect(job.woNo).toBeLessThan(300_000);
      // The route holds machine steps only: no ISM / BTS pseudo operations.
      expect(job.operations.map((o) => [o.seq, o.machineCode, o.plannedOn, o.plannedQty])).toEqual([
        [20, m1, "2033-03-03", 1000],
        [30, m2, "2033-03-04", 1000],
      ]);
      // 30 min setup + 1000 at 1000/h x crew 2.
      expect(job.operations[0]!.estimatedHours).toBe(2.5);

      const outstanding = yield* client.listWorksOrders({ customerCode, jobSheetPrinted: false });
      expect(outstanding.map((w) => w.woNo)).toEqual([job.woNo]);
      yield* client.markJobSheetPrinted({ woNo: job.woNo });
      const printed = yield* client.listWorksOrders({ customerCode, jobSheetPrinted: true });
      expect(printed.map((w) => w.woNo)).toEqual([job.woNo]);
      const onMachine = yield* client.listWorksOrders({ machineCode: m2, outstandingOnly: true });
      expect(onMachine.map((w) => w.woNo)).toEqual([job.woNo]);

      const updated = yield* client.updateWorksOrder({
        woNo: job.woNo,
        quantity: 1100,
        specialRequirements: "Band in 25s",
      });
      expect(updated.quantity).toBe(1100);
      expect(updated.specialRequirements).toBe("Band in 25s");
      expect(updated.operations.every((o) => o.plannedQty === 1100)).toBe(true);

      const missing = yield* client.getWorksOrder({ woNo: 1 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("plans an operation on a working day and pushes later operations", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, m1, m2, op } = yield* stockJob;
      // m2 is closed on Tuesday 2033-03-08.
      yield* sql`INSERT INTO calendar_days (machine_code, day, hours) VALUES (${m2}, '2033-03-08', 0)`;

      // Saturday snaps past the catch-up Monday to Tuesday; m2 (Friday) moves after it,
      // skipping its closed Tuesday.
      const ops = yield* client.planOperation({
        operationId: op(m1).id,
        plannedOn: day("2033-03-05"),
        sequenceOnDay: 2,
      });
      const byMachine = new Map(ops.map((o) => [o.machineCode, o]));
      expect(byMachine.get(m1)!.plannedOn).toBe("2033-03-08");
      expect(byMachine.get(m1)!.sequenceOnDay).toBe(2);
      expect(byMachine.get(m2)!.plannedOn).toBe("2033-03-09");

      // A locked operation stays put; pushLater false leaves later operations alone.
      yield* client.planOperation({
        operationId: op(m2).id,
        plannedOn: day("2033-03-09"),
        lock: true,
      });
      const locked = yield* client.planOperation({
        operationId: op(m1).id,
        plannedOn: day("2033-03-14"),
      });
      expect(locked.find((o) => o.machineCode === m2)!.plannedOn).toBe("2033-03-09");
      const early = yield* client.planOperation({
        operationId: op(m1).id,
        plannedOn: day("2033-03-02"),
        pushLater: false,
      });
      expect(early.find((o) => o.machineCode === m1)!.plannedOn).toBe("2033-03-02");
    }),
  );

  it.effect("shows a machine schedule with hours and capacity", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, m1, m2, job } = yield* stockJob;
      yield* sql`INSERT INTO calendar_days (machine_code, day, hours) VALUES (${m1}, '2033-03-04', 4)`;
      const schedule = yield* client.machineSchedule({
        machineCode: m1,
        from: day("2033-03-03"),
        to: day("2033-03-06"),
      });
      expect(schedule.operations).toHaveLength(1);
      expect(schedule.operations[0]).toMatchObject({
        woNo: job.woNo,
        plannedOn: "2033-03-03",
        estimatedHours: 2.5,
        remainingQty: 1000,
        late: false,
      });
      expect(
        schedule.days.map((d) => [d.day, d.operationCount, d.plannedHours, d.capacityHours]),
      ).toEqual([
        ["2033-03-03", 1, 2.5, 9.5],
        ["2033-03-04", 0, 0, 4],
        ["2033-03-05", 0, 0, 0],
        ["2033-03-06", 0, 0, 0],
      ]);

      // Every machine at once: each keeps its own calendar, the plant's rows apply to all.
      yield* sql`INSERT INTO calendar_days (machine_code, day, hours) VALUES (${m2}, '2033-03-03', 6)`;
      const plant = yield* client.machineSchedule({
        from: day("2033-03-03"),
        to: day("2033-03-04"),
      });
      const capacity = (machineCode: string) =>
        plant.days.filter((d) => d.machineCode === machineCode).map((d) => d.capacityHours);
      expect(capacity(m1)).toEqual([9.5, 4]);
      expect(capacity(m2)).toEqual([6, 9.5]);

      const tooLong = yield* client
        .machineSchedule({ machineCode: m1, from: day("2033-01-01"), to: day("2033-12-31") })
        .pipe(Effect.flip);
      expect(tooLong._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("books production, receives finished stock and corrects bookings", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, m1, job, op, partId, operatorCode } = yield* stockJob;
      const key = `zz-${zz()}`;

      const booking = yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 600,
        scrapQty: 10,
        setupHours: 0.5,
        runHours: 1.25,
        operatorCode,
        idempotencyKey: key,
      });
      expect(booking.goodQty).toBe(600);
      expect(booking.operatorCode).toBe(operatorCode);
      const retry = yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 600,
        operatorCode,
        idempotencyKey: key,
      });
      expect(retry!.id).toBe(booking.id);
      let current = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(current.status).toBe("in_progress");
      const m1Op = current.operations.find((o) => o.machineCode === m1)!;
      expect([m1Op.bookedQty, m1Op.scrappedQty, m1Op.remainingQty, m1Op.runHours]).toEqual([
        600, 10, 390, 1.25,
      ]);

      const nothing = yield* client
        .bookProduction({ operationId: op(m1).id, goodQty: 0, operatorCode })
        .pipe(Effect.flip);
      expect(nothing._tag).toBe("ValidationFailed");
      const badPallets = yield* client
        .bookToStock({
          woNo: job.woNo,
          quantity: 500,
          pallets: [{ quantity: 300 }, { quantity: 100 }],
        })
        .pipe(Effect.flip);
      expect(badPallets._tag).toBe("ValidationFailed");

      const receiptKey = `zz-${zz()}`;
      const receipt = yield* client.bookToStock({
        woNo: job.woNo,
        quantity: 500,
        pallets: [{ quantity: 300 }, { quantity: 200 }],
        notes: "First run",
        idempotencyKey: receiptKey,
      });
      expect(receipt).toMatchObject({ woNo: job.woNo, quantity: 500, notes: "First run" });
      expect(receipt.palletIds).toHaveLength(2);
      const again = yield* client.bookToStock({
        woNo: job.woNo,
        quantity: 500,
        idempotencyKey: receiptKey,
      });
      expect(again.id).toBe(receipt.id);
      const pallets = yield* sql<{ quantity: number; partId: number; woNo: number | null }>`
        SELECT quantity::float8 AS quantity, part_id AS "partId", works_order_no AS "woNo"
        FROM pallets WHERE id IN (${receipt.palletIds[0]!}, ${receipt.palletIds[1]!})
        ORDER BY id
      `;
      // A stock job's stock is free stock: its pallets are not allocated to the job.
      expect(pallets).toEqual([
        { quantity: 300, partId, woNo: null },
        { quantity: 200, partId, woNo: null },
      ]);
      current = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(current.bookedToStockQty).toBe(500);
      expect(current.receipts.map((r) => r.id)).toEqual([receipt.id]);
      expect(current.pallets.map((p) => p.producedQty)).toEqual([300, 200]);
      expect(current.bookings).toHaveLength(1);
      const [stamp] = yield* sql<{ createdBy: string }>`
        SELECT created_by AS "createdBy" FROM job_receipts WHERE id = ${receipt.id}
      `;
      expect(stamp!.createdBy).toBe(testUser.id);

      // Corrections are new rows with deltas; totals never go negative.
      const correction = yield* client.correctBooking({
        bookingId: booking.id,
        goodQty: -100,
        notes: "Miscounted",
      });
      expect(correction.correctsId).toBe(booking.id);
      expect(correction.goodQty).toBe(-100);
      const negative = yield* client
        .correctBooking({ bookingId: booking.id, goodQty: -1000 })
        .pipe(Effect.flip);
      expect(negative._tag).toBe("ValidationFailed");

      // Two people had the booking open: the second is told, not taken off again.
      const { goodQty, scrapQty, setupHours, runHours, downHours } = booking;
      const was = { goodQty, scrapQty, setupHours, runHours, downHours };
      const stale = yield* client
        .correctBooking({ bookingId: booking.id, goodQty: -100, was })
        .pipe(Effect.flip);
      expect(stale._tag).toBe("InvalidState");
      expect(stale.message).toContain("Somebody else corrected this booking");

      const listed = yield* client.listBookings({ woNo: job.woNo });
      expect(listed.map((b) => b.id).sort()).toEqual([booking.id, correction.id].sort());
      const byMachine = yield* client.listBookings({ machineCode: m1 });
      expect(byMachine.map((b) => b.id).sort()).toEqual([booking.id, correction.id].sort());
      const afterCorrection = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(afterCorrection.operations.find((o) => o.machineCode === m1)!.bookedQty).toBe(500);

      // Jobs with bookings cannot be cancelled; completing closes every operation.
      const cancel = yield* client.cancelWorksOrder({ woNo: job.woNo }).pipe(Effect.flip);
      expect(cancel._tag).toBe("InvalidState");
      const completed = yield* client.completeWorksOrder({ woNo: job.woNo });
      expect(completed.status).toBe("complete");
      expect(completed.completedAt).not.toBeNull();
      expect(completed.operations.every((o) => o.completedAt !== null)).toBe(true);
      // Finished stock still comes off a complete job; a stock job keeps it on completion.
      yield* client.bookToStock({ woNo: job.woNo, quantity: 1 });
      const again2 = yield* client.completeWorksOrder({ woNo: job.woNo });
      expect(again2.onHandQty).toBe(501);
      expect(again2.leftovers).toEqual([]);
    }),
  );

  it.effect("issues board to a job and takes returns", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { client, job } = yield* stockJob;
      const board = yield* fixtures.boardPart();
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 400,
        unitCost: 3.22,
        reference: "test",
      });
      const [issued] = yield* client.issueMaterial({
        woNo: job.woNo,
        palletId,
        quantity: 150,
      });
      expect(issued).toMatchObject({ quantity: 150, unitCost: 3.22, returnableQty: 150 });
      expect((yield* ledger.lockPallet(palletId)).quantity).toBe(250);

      const tooMuch = yield* client
        .issueMaterial({ woNo: job.woNo, palletId, quantity: 251 })
        .pipe(Effect.flip);
      expect(tooMuch._tag).toBe("InsufficientStock");

      let current = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(current.issuedQty).toBe(150);
      expect(current.status).toBe("in_progress");

      const returned = yield* client.reverseMaterialIssue({ issueId: issued!.id, quantity: 50 });
      expect(returned).toMatchObject({ quantity: -50, reversalOf: issued!.id });
      expect((yield* ledger.lockPallet(palletId)).quantity).toBe(300);
      const overReturn = yield* client
        .reverseMaterialIssue({ issueId: issued!.id, quantity: 200 })
        .pipe(Effect.flip);
      expect(overReturn._tag).toBe("ValidationFailed");
      yield* client.reverseMaterialIssue({ issueId: issued!.id });
      const done = yield* client.reverseMaterialIssue({ issueId: issued!.id }).pipe(Effect.flip);
      expect(done._tag).toBe("InvalidState");

      current = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(current.issuedQty).toBe(0);
      expect(current.materialIssues.map((i) => i.quantity)).toEqual([150, -50, -100]);
      expect((yield* ledger.lockPallet(palletId)).quantity).toBe(400);

      // Material went to the job, so it cannot be cancelled.
      const cancel = yield* client.cancelWorksOrder({ woNo: job.woNo }).pipe(Effect.flip);
      expect(cancel._tag).toBe("InvalidState");
    }),
  );

  it.effect("lets the shop floor book a job but not plan or change it", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { client, job, m1, m2, op, operatorCode } = yield* stockJob;
      const shopfloor = asRoles(["shopfloor"]);
      const refusedEdit = <A, E, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(
          shopfloor,
          Effect.flip,
          Effect.map((error) =>
            expect(error).toMatchObject({ _tag: "Forbidden", permission: "production.edit" }),
          ),
        );

      // Bookings, corrections, board issued, stock received and operations ticked off.
      const booking = yield* client
        .bookProduction({ operationId: op(m1).id, goodQty: 400, operatorCode })
        .pipe(shopfloor);
      expect(booking.goodQty).toBe(400);
      yield* client.correctBooking({ bookingId: booking.id, goodQty: -10 }).pipe(shopfloor);
      const board = yield* fixtures.boardPart();
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 100,
        unitCost: 3.22,
        reference: "test",
      });
      yield* client.issueMaterial({ woNo: job.woNo, palletId, quantity: 40 }).pipe(shopfloor);
      yield* client.bookToStock({ woNo: job.woNo, quantity: 300 }).pipe(shopfloor);
      const completed = yield* client.completeOperation({ operationId: op(m1).id }).pipe(shopfloor);
      expect(completed.completedAt).not.toBeNull();
      const seen = yield* client.getWorksOrder({ woNo: job.woNo }).pipe(shopfloor);
      expect(seen.operations.find((o) => o.machineCode === m1)!.bookedQty).toBe(390);

      // Planning and changing the job are the planners'.
      yield* refusedEdit(
        client.planOperation({ operationId: op(m2).id, plannedOn: day("2033-03-07") }),
      );
      yield* refusedEdit(
        client.moveOperation({ operationId: op(m2).id, plannedOn: day("2033-03-07") }),
      );
      yield* refusedEdit(client.unplanOperation({ operationId: op(m2).id }));
      yield* refusedEdit(client.updateJobOperation({ operationId: op(m2).id, operators: 3 }));
      yield* refusedEdit(client.updateWorksOrder({ woNo: job.woNo, jobNotes: "Nope" }));
      yield* refusedEdit(client.markJobSheetPrinted({ woNo: job.woNo }));
      yield* refusedEdit(client.completeWorksOrder({ woNo: job.woNo }));
    }),
  );

  it.effect("refuses bookings from read-only staff", () =>
    Effect.gen(function* () {
      const { client, job, m1, op, operatorCode } = yield* stockJob;
      const readonly = asRoles(["readonly"]);
      const seen = yield* client.getWorksOrder({ woNo: job.woNo }).pipe(readonly);
      expect(seen.woNo).toBe(job.woNo);
      yield* client.listBookings({ woNo: job.woNo }).pipe(readonly);

      const refusals = [
        yield* client
          .bookProduction({ operationId: op(m1).id, goodQty: 10, operatorCode })
          .pipe(readonly, Effect.flip),
        yield* client.bookToStock({ woNo: job.woNo, quantity: 10 }).pipe(readonly, Effect.flip),
        yield* client.completeOperation({ operationId: op(m1).id }).pipe(readonly, Effect.flip),
      ];
      for (const error of refusals) {
        expect(error).toMatchObject({ _tag: "Forbidden", permission: "production.book" });
      }
      const booked = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(booked.bookings).toHaveLength(0);
    }),
  );

  it.effect("blanks the costs of issued material and received stock without costs.view", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { client, job } = yield* stockJob;
      const board = yield* fixtures.boardPart();
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 100,
        unitCost: 3.22,
        reference: "test",
      });
      const shopfloor = asRoles(["shopfloor"]);

      const [issued] = yield* client
        .issueMaterial({ woNo: job.woNo, palletId, quantity: 40 })
        .pipe(shopfloor);
      expect(issued).toMatchObject({ quantity: 40, unitCost: null });
      const returned = yield* client
        .reverseMaterialIssue({ issueId: issued!.id, quantity: 10 })
        .pipe(shopfloor);
      expect(returned).toMatchObject({ quantity: -10, unitCost: null });
      const receipt = yield* client.bookToStock({ woNo: job.woNo, quantity: 200 }).pipe(shopfloor);
      expect(receipt.unitCost).toBeNull();

      // The production office sees the job without costs too; costs.view sees them.
      for (const role of ["production", "readonly", "shopfloor"] as const) {
        const seen = yield* client.getWorksOrder({ woNo: job.woNo }).pipe(asRoles([role]));
        expect(seen.materialIssues.map((i) => i.unitCost)).toEqual([null, null]);
        expect(seen.receipts.map((r) => r.unitCost)).toEqual([null]);
      }
      const costed = yield* client.getWorksOrder({ woNo: job.woNo }).pipe(asRoles(["purchasing"]));
      expect(costed.materialIssues.map((i) => i.unitCost)).toEqual([3.22, 3.22]);
      // A stock job has no order line, so its stock goes in at the spec's cost for 1000.
      expect(costed.receipts.map((r) => r.unitCost)).toEqual([1]);
    }),
  );

  it.effect("changes a step's operation, setup, speed and crew, and its hours follow", () =>
    Effect.gen(function* () {
      const { client, m1, m2, job, op, operatorCode } = yield* stockJob;
      const operationCode = yield* fixtures.referenceCode("operation_code", zz("OP"));

      const edited = yield* client.updateJobOperation({
        operationId: op(m2).id,
        operationCode,
        setupMinutes: 45,
        runSpeed: 500,
        operators: 3,
      });
      expect(edited).toMatchObject({
        machineCode: m2,
        operationCode,
        setupMinutes: 45,
        runSpeed: 500,
        operators: 3,
        // The step stays on its day with its quantity: only its hours move.
        plannedOn: op(m2).plannedOn,
        plannedQty: 1000,
        // 45 min setup + 1000 at 500/h x crew 3.
        estimatedHours: 6.75,
      });
      const schedule = yield* client.machineSchedule({
        machineCode: m2,
        from: day("2033-03-04"),
        to: day("2033-03-04"),
      });
      expect(schedule.operations.map((o) => [o.woNo, o.estimatedHours])).toEqual([
        [job.woNo, 6.75],
      ]);
      // The other step keeps its own figures.
      const after = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(after.operations.find((o) => o.machineCode === m1)).toMatchObject({
        operationCode: op(m1).operationCode,
        setupMinutes: 30,
        runSpeed: 1000,
        operators: 2,
        estimatedHours: 2.5,
      });

      // One figure on its own leaves the rest as they were.
      const crew = yield* client.updateJobOperation({ operationId: op(m2).id, operators: 1 });
      expect(crew).toMatchObject({ operationCode, setupMinutes: 45, runSpeed: 500, operators: 1 });
      const cleared = yield* client.updateJobOperation({
        operationId: op(m2).id,
        operationCode: null,
      });
      expect(cleared.operationCode).toBeNull();

      const unknown = yield* client
        .updateJobOperation({ operationId: op(m2).id, operationCode: "ZZNOPE" })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("UnknownReference");

      // Once work is booked on a step its figures stay: booked time is costed with them.
      yield* client.bookProduction({ operationId: op(m1).id, goodQty: 5, operatorCode });
      for (const change of [
        { operators: 4 },
        { runSpeed: 800 },
        { setupMinutes: 10 },
        { operationCode },
      ]) {
        const booked = yield* client
          .updateJobOperation({ operationId: op(m1).id, ...change })
          .pipe(Effect.flip);
        expect(booked).toMatchObject({
          _tag: "InvalidState",
          message: "an operation with bookings keeps its operation, setup, speed and crew",
        });
      }
      // Sending what the step already has changes nothing and is not refused.
      const same = yield* client.updateJobOperation({ operationId: op(m1).id, operators: 2 });
      expect(same.operators).toBe(2);

      // A step ticked complete on a job still open stays as it is too.
      yield* client.completeOperation({ operationId: op(m1).id });
      const done = yield* client
        .updateJobOperation({ operationId: op(m1).id, plannedQty: 900 })
        .pipe(Effect.flip);
      expect(done).toMatchObject({ _tag: "InvalidState", message: "operation is complete" });
      const fresh = yield* stockJob;
      yield* client.cancelWorksOrder({ woNo: fresh.job.woNo });
      const cancelled = yield* client
        .updateJobOperation({ operationId: fresh.op(fresh.m1).id, runSpeed: 800 })
        .pipe(Effect.flip);
      expect(cancelled._tag).toBe("InvalidState");
    }),
  );

  it.effect("edits a job's routing and cancels an untouched job", () =>
    Effect.gen(function* () {
      const { client, m1, job, op, operatorCode } = yield* stockJob;
      const m3 = yield* fixtures.machine();

      const added = yield* client.addJobOperation({
        woNo: job.woNo,
        seq: 25,
        machineCode: m3,
        plannedOn: day("2033-03-05"),
      });
      expect(added).toMatchObject({
        seq: 25,
        machineCode: m3,
        setupMinutes: 30,
        runSpeed: 1000,
        operators: 2,
        plannedQty: 1000,
        // Saturday snaps past the catch-up Monday.
        plannedOn: "2033-03-08",
      });
      const duplicate = yield* client
        .addJobOperation({ woNo: job.woNo, seq: 25, machineCode: m3 })
        .pipe(Effect.flip);
      expect(duplicate._tag).toBe("AlreadyExists");

      const moved = yield* client.updateJobOperation({
        operationId: added.id,
        machineCode: m1,
        setupMinutes: 15,
      });
      expect([moved.machineCode, moved.setupMinutes]).toEqual([m1, 15]);

      yield* client.bookProduction({ operationId: op(m1).id, goodQty: 5, operatorCode });
      const bookedMove = yield* client
        .updateJobOperation({ operationId: op(m1).id, machineCode: m3 })
        .pipe(Effect.flip);
      expect(bookedMove._tag).toBe("InvalidState");
      const bookedDelete = yield* client
        .deleteJobOperation({ operationId: op(m1).id })
        .pipe(Effect.flip);
      expect(bookedDelete._tag).toBe("InvalidState");

      yield* client.deleteJobOperation({ operationId: added.id });
      const after = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(after.operations.map((o) => o.seq)).toEqual([20, 30]);

      // A fresh job with nothing booked can be cancelled, and then refuses bookings.
      const fresh = yield* stockJob;
      const cancelled = yield* fresh.client.cancelWorksOrder({ woNo: fresh.job.woNo });
      expect(cancelled.status).toBe("cancelled");
      const refused = yield* fresh.client
        .bookProduction({
          operationId: fresh.op(fresh.m1).id,
          goodQty: 1,
          operatorCode: fresh.operatorCode,
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
    }),
  );

  it.effect("prints the item's hand holes and packing on the job sheet", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob;
      const sql = yield* SqlClient.SqlClient;
      const plain = yield* client.getJobSheet({ woNo: job.woNo });
      expect([plain.handHoles, plain.packing]).toEqual([
        "none",
        {
          palletQtyFixed: false,
          labelsPerPallet: 0,
          straps: 0,
          maxPalletHeight16ths: 0,
          overhang: false,
          shrinkWrap: false,
          shroud: "none",
        },
      ]);
      yield* sql`
        UPDATE spec_versions v SET hand_holes = 'slits', pallet_qty_fixed = true,
               labels_per_pallet = 2, straps = 4, max_pallet_height_16ths = 768,
               overhang = true, shrink_wrap = true, shroud = 'base'
        FROM parts p WHERE p.id = ${job.partId} AND v.id = p.spec_version_id
      `;
      const sheet = yield* client.getJobSheet({ woNo: job.woNo });
      expect([sheet.handHoles, sheet.packing]).toEqual([
        "slits",
        {
          palletQtyFixed: true,
          labelsPerPallet: 2,
          straps: 4,
          maxPalletHeight16ths: 768,
          overhang: true,
          shrinkWrap: true,
          shroud: "base",
        },
      ]);
    }),
  );

  it.effect("prints a second component's blank and its sheets on the job sheet", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob;
      const sql = yield* SqlClient.SqlClient;
      expect((yield* client.getJobSheet({ woNo: job.woNo })).secondComponent).toBeNull();
      // A 10" x 30" second blank, three out across: 1,000 boxes take 334 sheets of it.
      yield* sql`
        UPDATE spec_versions v SET blank2_width_16ths = 160, blank2_length_16ths = 480,
               number_out_deckle2 = 3
        FROM parts p WHERE p.id = ${job.partId} AND v.id = p.spec_version_id
      `;
      const sheet = yield* client.getJobSheet({ woNo: job.woNo });
      expect(sheet.secondComponent).toEqual({
        blankWidth16ths: 160,
        blankLength16ths: 480,
        numberOutDeckle: 3,
        numberOutChop: 1,
        piecesPerBox: 1,
        sheetDeckle16ths: 480,
        sheetChop16ths: 480,
        sheetsRequired: 334,
        // 334 sheets of 30" x 30" (6.25 ft²): 2,087.5 ft².
        msf: 2.088,
      });
    }),
  );

  it.effect("prints a job sheet with the item, board, scores and route", () =>
    Effect.gen(function* () {
      const { client, customerCode, m1, m2, job } = yield* stockJob;
      const sql = yield* SqlClient.SqlClient;
      const grade = zz("ECT");
      const board = yield* fixtures.boardPart(grade, 244, 1004);
      // Two blanks out of the 15 1/4" x 62 3/4" stock sheet, with scores.
      yield* sql`
        UPDATE spec_versions v SET stock_board_part_id = ${board.partId}, number_out_deckle = 2,
               mill_scores_16ths = '{34,225,34}', cross_scores_16ths = '{20,194,162,194,166}',
               job_notes = 'Spec note', die_ref = ${zz("D")}, printed = true,
               print_ref = ${zz("P")}
        FROM parts p WHERE p.id = ${job.partId} AND v.id = p.spec_version_id
      `;
      const [tools] = yield* sql<{ dieRef: string; printRef: string }>`
        SELECT v.die_ref AS "dieRef", v.print_ref AS "printRef"
        FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id WHERE p.id = ${job.partId}
      `;
      yield* sql`
        INSERT INTO tooling (kind, number, location) VALUES ('die', ${tools!.dieRef}, 'B-12')
      `;

      const sheet = yield* client.getJobSheet({ woNo: job.woNo });
      expect(sheet.woNo).toBe(job.woNo);
      expect(sheet.customerCode).toBe(customerCode);
      expect(sheet.orderNo).toBeNull();
      expect(sheet.quantity).toBe(1000);
      expect(sheet.docketType).toBe("box");
      expect([sheet.length16ths, sheet.width16ths, sheet.depth16ths]).toEqual([192, 160, 128]);
      expect([sheet.blankWidth16ths, sheet.blankLength16ths]).toEqual([293, 736]);
      expect(sheet.millScores16ths).toEqual([34, 225, 34]);
      expect(sheet.crossScores16ths).toEqual([20, 194, 162, 194, 166]);
      // Where the die is kept, from the tool locations; the plate's place is not recorded.
      expect([sheet.dieRef, sheet.dieLocation]).toEqual([tools!.dieRef, "B-12"]);
      expect([sheet.printed, sheet.printRef, sheet.plateLocation]).toEqual([
        true,
        tools!.printRef,
        null,
      ]);
      expect(sheet.jobNotes).toBe("Test job");
      expect(sheet.board).toMatchObject({
        source: "stock",
        partNo: `${grade}-0244x1004`,
        sheetDeckle16ths: 244,
        sheetChop16ths: 1004,
        numberUp: 2,
        sheetsRequired: 500,
      });
      expect(sheet.operations.map((o) => [o.seq, o.machineCode, o.plannedOn])).toEqual([
        [20, m1, "2033-03-03"],
        [30, m2, "2033-03-04"],
      ]);
      expect(sheet.jobSheetPrintedAt).toBeNull();

      const missing = yield* client.getJobSheet({ woNo: 999_999_998 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");

      // The shop floor gets the customer's name, not its address or phone (docs/auth.md).
      yield* sql`
        UPDATE customers SET address_lines = ${["9 ZZ Account St"]}, city = 'Zedton',
               phone = '604-555-0100'
        WHERE code = ${customerCode}
      `;
      const floor = yield* client.getJobSheet({ woNo: job.woNo }).pipe(asRoles(["shopfloor"]));
      expect(floor.customerCode).toBe(customerCode);
      expect(floor.invoiceAddress).toMatchObject({
        name: floor.customerName,
        lines: [],
        city: "",
        phone: "",
      });
      const office = yield* client.getJobSheet({ woNo: job.woNo }).pipe(asRoles(["production"]));
      expect(office.invoiceAddress).toMatchObject({
        lines: ["9 ZZ Account St"],
        city: "Zedton",
        phone: "604-555-0100",
      });
    }),
  );

  it.effect("prints the sheet ordered for the job before the stock sheet", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob;
      const sql = yield* SqlClient.SqlClient;
      const board = yield* fixtures.boardPart(zz("ECT"), 244, 1004);
      const setSpec = (sheet: readonly [number, number]) => sql`
        UPDATE spec_versions v SET stock_board_part_id = ${board.partId},
               blank_width_16ths = 176, blank_length_16ths = 176,
               number_out_deckle = 4, number_out_chop = 7,
               sheet_deckle_16ths = ${sheet[0]}, sheet_chop_16ths = ${sheet[1]}
        FROM parts p WHERE p.id = ${job.partId} AND v.id = p.spec_version_id
      `;
      // 11" pads 4 × 7 on a 48" × 80" sheet: 1,000 ÷ 28 = 36 sheets.
      yield* setSpec([768, 1280]);
      expect((yield* client.getJobSheet({ woNo: job.woNo })).board).toMatchObject({
        sheetDeckle16ths: 768,
        sheetChop16ths: 1280,
        numberUp: 28,
        sheetsRequired: 36,
        // 36 sheets of 48" x 80": 960 ft².
        msf: 0.96,
      });
      // No ordered sheet: the stock sheet.
      yield* setSpec([0, 0]);
      expect((yield* client.getJobSheet({ woNo: job.woNo })).board).toMatchObject({
        sheetDeckle16ths: 244,
        sheetChop16ths: 1004,
        sheetsRequired: 36,
      });
    }),
  );

  it.effect("counts a two-piece box's blanks from its style's components, not its words", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob;
      const sql = yield* SqlClient.SqlClient;
      const board = yield* fixtures.boardPart(zz("ECT"), 768, 1280);
      yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
      // A style whose name says two-piece but has no components is one piece...
      const [worded] = yield* sql<{ id: number }>`
        INSERT INTO styles (style_no, flute_code, description)
        VALUES (${zz("W")}, 'ZZF', 'ZZ RSC 2-piece') RETURNING id
      `;
      // ...and one whose first component is two of a half box is two-piece.
      const [halves] = yield* sql<{ id: number }>`
        INSERT INTO styles (style_no, flute_code, description)
        VALUES (${zz("H")}, 'ZZF', 'ZZ shipper') RETURNING id
      `;
      yield* sql`
        INSERT INTO style_components (style_id, component_no, description, quantity)
        VALUES (${halves!.id}, 1, 'Half box', 2)
      `;
      const setStyle = (styleId: number) => sql`
        UPDATE spec_versions v SET style_id = ${styleId}, stock_board_part_id = ${board.partId},
               number_out_deckle = 2, number_out_chop = 1
        FROM parts p WHERE p.id = ${job.partId} AND v.id = p.spec_version_id
      `;
      const demand = sql<{ required: number }>`
        SELECT r.required::float8 AS required FROM parts p ${partFigures(sql, [])}
        WHERE p.id = ${board.partId}
      `;

      yield* setStyle(worded!.id);
      const one = yield* client.getJobSheet({ woNo: job.woNo });
      expect([one.piecesPerBox, one.board?.sheetsRequired]).toEqual([1, 500]);
      expect((yield* client.getWorksOrder({ woNo: job.woNo })).boardRequiredQty).toBe(500);
      expect((yield* demand)[0]!.required).toBe(500);

      // 1,000 boxes of two half-blanks, 2 up: 1,000 sheets on the sheet, the job and the stock.
      yield* setStyle(halves!.id);
      const two = yield* client.getJobSheet({ woNo: job.woNo });
      expect([two.piecesPerBox, two.board?.sheetsRequired]).toEqual([2, 1000]);
      const wo = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(wo.boardRequiredQty).toBe(1000);
      expect((yield* demand)[0]!.required).toBe(1000);
    }),
  );

  it.effect("counts a second component's sheets on the job's board and its board demand", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob;
      const sql = yield* SqlClient.SqlClient;
      const board = yield* fixtures.boardPart(zz("ECT"), 768, 1280);
      // The second component's 12 1/2" x 18 3/4" blank, 3 x 2 out: a 37 1/2" sheet square.
      const [sheet2] = yield* sql<{ id: number }>`
        INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths, is_stock_board)
        VALUES (${zz("C2")}, 'board', ${board.materialId}, 600, 600, true) RETURNING id
      `;
      // Another grade's sheet of the same size is not the second component's.
      const other = yield* fixtures.boardPart(zz("OT"), 600, 600);
      yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
      const [style] = yield* sql<{ id: number }>`
        INSERT INTO styles (style_no, flute_code, description)
        VALUES (${zz("TC")}, 'ZZF', 'ZZ tray and lid') RETURNING id
      `;
      yield* sql`
        INSERT INTO style_components (style_id, component_no, description, quantity)
        VALUES (${style!.id}, 1, 'Tray', 1), (${style!.id}, 2, 'Lid insert', 2)
      `;
      yield* sql`
        UPDATE spec_versions v SET style_id = ${style!.id}, stock_board_part_id = ${board.partId},
               number_out_deckle = 2, number_out_chop = 1,
               blank2_width_16ths = 200, blank2_length_16ths = 300,
               number_out_deckle2 = 3, number_out_chop2 = 2
        FROM parts p WHERE p.id = ${job.partId} AND v.id = p.spec_version_id
      `;
      const demand = (partId: number) =>
        sql<{ required: number }>`
          SELECT r.required::float8 AS required FROM parts p ${partFigures(sql, [])}
          WHERE p.id = ${partId}
        `.pipe(Effect.map((rows) => rows[0]!.required));

      // 1,000 boxes: 500 sheets of the tray, 2 up; 2,000 lid inserts 6 up are 334 sheets.
      const docket = yield* client.getJobSheet({ woNo: job.woNo });
      expect([docket.board?.sheetsRequired, docket.secondComponent?.sheetsRequired]).toEqual([
        500, 334,
      ]);
      expect((yield* client.getWorksOrder({ woNo: job.woNo })).boardRequiredQty).toBe(834);
      const [planned] = yield* sql<{ sheets: number }>`
        SELECT (${sql.literal(JOB_BOARD_JSON)} ->> 'sheetsRequired')::int AS sheets
        FROM works_orders w ${sql.literal(WORKS_ORDER_JOINS)} WHERE w.wo_no = ${job.woNo}
      `;
      expect(planned!.sheets).toBe(834);
      expect(yield* demand(board.partId)).toBe(500);
      expect(yield* demand(sheet2!.id)).toBe(334);
      expect(yield* demand(other.partId)).toBe(0);

      // Sheets of the second component's size issued to the job come off its demand only.
      const [pallet] = yield* sql<{ id: number }>`
        INSERT INTO pallets (part_id, quantity) VALUES (${sheet2!.id}, 0) RETURNING id
      `;
      yield* sql`
        INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity)
        VALUES (${job.woNo}, ${pallet!.id}, ${sheet2!.id}, 100)
      `;
      expect(yield* demand(board.partId)).toBe(500);
      expect(yield* demand(sheet2!.id)).toBe(234);
    }),
  );

  it.effect("prints a laminated job's inner sleeve, cut to the outer's scores", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ProductionRpcs);
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
      const sleeveGrade = zz("SL");
      const sleeveBoard = yield* fixtures.boardPart(sleeveGrade, 240, 740);
      // The blank is 293 × 736: flap, depth, flap across; glue tab and four panels around.
      yield* sql`
        UPDATE spec_versions SET inner_sleeve = true,
               inner_stock_board_part_id = ${sleeveBoard.partId},
               mill_scores_16ths = '{34,225,34}', cross_scores_16ths = '{20,194,162,194,166}'
        WHERE id = ${spec.specVersionId}
      `;
      // The first step makes the sleeve; the job copies which piece each step makes.
      yield* sql`
        UPDATE spec_route_ops SET piece = 'inner'
        WHERE spec_version_id = ${spec.specVersionId} AND machine_code = ${m1}
      `;
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const job = yield* client.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: day("2033-03-03"),
      });
      const sheet = yield* client.getJobSheet({ woNo: job.woNo });
      expect(sheet.docketType).toBe("laminated");
      expect(sheet.operations.map((o) => [o.machineCode, o.piece])).toEqual([
        [m1, "inner"],
        [m2, "outer"],
      ]);
      expect(sheet.innerSleeve?.board).toMatchObject({
        source: "stock",
        partNo: `${sleeveGrade}-0240x0740`,
        sheetDeckle16ths: 240,
        sheetChop16ths: 740,
        numberUp: 1,
        sheetsRequired: 1000,
      });
      // The docket cuts the sleeve to the outer's own scores: nothing of its own to differ.
      expect(innerSleeveOf(sheet)).toEqual({
        blankWidth16ths: 225,
        blankLength16ths: 736,
        crossScores16ths: [20, 194, 162, 194, 166],
      });
      expect(sheet.innerSleeve).toMatchObject({
        blankWidth16ths: 0,
        blankLength16ths: 0,
        crossScores16ths: [],
      });

      // A bigger stock sheet takes 2 across and 2 down: a quarter of the sheets.
      const big = yield* fixtures.boardPart(zz("SL"), 480, 1480);
      yield* sql`
        UPDATE spec_versions SET inner_stock_board_part_id = ${big.partId}
        WHERE id = ${spec.specVersionId}
      `;
      const fourUp = yield* client.getJobSheet({ woNo: job.woNo });
      expect(fourUp.innerSleeve?.board).toMatchObject({ numberUp: 4, sheetsRequired: 250 });

      // A sleeve of its own size (a won quote's inner piece): the job sheet carries it.
      yield* sql`
        UPDATE spec_versions SET inner_blank_width_16ths = 208, inner_blank_length_16ths = 672,
               inner_cross_scores_16ths = '{24,176,160,176,136}'
        WHERE id = ${spec.specVersionId}
      `;
      const own = yield* client.getJobSheet({ woNo: job.woNo });
      expect(own.innerSleeve).toMatchObject({
        blankWidth16ths: 208,
        blankLength16ths: 672,
        crossScores16ths: [24, 176, 160, 176, 136],
      });

      // A plain box has no sleeve.
      const plain = yield* stockJob;
      const plainSheet = yield* plain.client.getJobSheet({ woNo: plain.job.woNo });
      expect(plainSheet.innerSleeve).toBeNull();
      expect(plainSheet.operations.every((o) => o.piece === "outer")).toBe(true);
    }),
  );

  it("picks the docket from the item and route", () => {
    const base = {
      texts: ["Regular slotted container"],
      dieCut: false,
      twoDimensional: false,
      depth16ths: 96,
      operationCapabilities: [["printer", "slotter"]],
      operationTexts: ["Flexo folder-gluer"],
    };
    expect(docketTypeOf(base)).toBe("box");
    expect(docketTypeOf({ ...base, texts: ["Partition set 4 x 6"] })).toBe("partition");
    expect(docketTypeOf({ ...base, texts: ["Bottle divider"] })).toBe("partition");
    expect(docketTypeOf({ ...base, texts: ["Padded bottle divider"] })).toBe("partition");
    expect(docketTypeOf({ ...base, texts: ["Bin divider pad"], depth16ths: 0 })).toBe(
      "pad_die_cut",
    );
    expect(docketTypeOf({ ...base, operationTexts: ["Litho laminator"] })).toBe("laminated");
    expect(docketTypeOf({ ...base, innerSleeve: true })).toBe("laminated");
    expect(docketTypeOf({ ...base, operationCapabilities: [["assembler"]] })).toBe("labour");
    expect(docketTypeOf({ ...base, dieCut: true })).toBe("pad_die_cut");
    expect(docketTypeOf({ ...base, depth16ths: 0 })).toBe("pad_die_cut");
  });
});
