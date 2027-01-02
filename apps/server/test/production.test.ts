import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { docketTypeOf } from "../src/production/JobSheetRepo.ts";
import { JOB_BOARD_JSON } from "../src/production/jobBoardSql.ts";
import { WORKS_ORDER_JOINS } from "../src/production/rows.ts";
import { StockLedger } from "../src/shared/index.ts";
import { partFigures } from "../src/stock/figures.ts";
import { boardPallet, newItem, newStockJob, newStyle } from "./records.ts";
import {
  asRoles,
  type Columns,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  testUser,
  update,
  zz,
} from "./support.ts";

/**
 * A stock works order for 1000 of a finished part routed over two fresh machines, due on
 * Thursday 2033-03-03. New jobs are planned on their suggested days (m2 a working day before
 * the due date, m1 the day before that); the planner moves m1 to the due date and m2 to Friday.
 */
const stockJob = Effect.gen(function* () {
  const made = yield* newStockJob({ jobNotes: "Test job" });
  const { woNo, specVersionId, m1, m2, op } = made;
  expect(made.job.operations.map((o) => o.plannedOn)).toEqual(["2033-03-01", "2033-03-02"]);
  yield* rpc.planOperation({ operationId: op(m1), plannedOn: day("2033-03-03") });
  yield* rpc.planOperation({ operationId: op(m2), plannedOn: day("2033-03-04") });
  return {
    ...made,
    job: yield* made.reload,
    /** The job sheet, as it prints now. */
    jobSheet: rpc.getJobSheet({ woNo }),
    setSpec: (columns: Columns) => update("spec_versions", { id: specVersionId }, columns),
  };
});

/** Sheets of a board that open jobs still need. */
const demandFor = (partId: number) =>
  Effect.gen(function* () {
    const client = yield* SqlClient.SqlClient;
    const [demand] = yield* sql<{ required: number }>`
      SELECT r.required::float8 AS required FROM parts p ${partFigures(client, [], [])}
      WHERE p.id = ${partId}
    `;
    return demand!.required;
  });

suite("production RPCs", (it) => {
  it("creates a stock job with the item route and lists it", function* () {
    const { customerCode, m1, m2, woNo, job } = yield* stockJob;
    expect(job).toMatchObject({
      salesOrderLineId: null,
      customerCode,
      status: "open",
      jobNotes: "Test job",
      nextMachineCode: m1,
      // The route holds machine steps only: no ISM / BTS pseudo operations.
      operations: [
        // 30 min setup + 1000 at 1000/h x crew 2.
        {
          seq: 20,
          machineCode: m1,
          plannedOn: "2033-03-03",
          plannedQty: 1000,
          estimatedHours: 2.5,
        },
        { seq: 30, machineCode: m2, plannedOn: "2033-03-04", plannedQty: 1000 },
      ],
    });
    // Stock jobs have their own 7-digit series.
    expect(woNo).toBeGreaterThanOrEqual(10_001);
    expect(woNo).toBeLessThan(300_000);

    const outstanding = yield* rpc.listWorksOrders({ customerCode, jobSheetPrinted: false });
    expect(outstanding).toMatchObject([{ woNo }]);
    yield* rpc.markJobSheetPrinted({ woNo });
    const printed = yield* rpc.listWorksOrders({ customerCode, jobSheetPrinted: true });
    expect(printed).toMatchObject([{ woNo }]);
    const onMachine = yield* rpc.listWorksOrders({ machineCode: m2, outstandingOnly: true });
    expect(onMachine).toMatchObject([{ woNo }]);

    const change = { quantity: 1100, specialRequirements: "Band in 25s" };
    expect(yield* rpc.updateWorksOrder({ woNo, ...change })).toMatchObject({
      ...change,
      operations: [{ plannedQty: 1100 }, { plannedQty: 1100 }],
    });

    yield* rpc.getWorksOrder({ woNo: 1 }).pipe(refusedAs("NotFound"));
  });

  it("plans an operation on a working day and pushes later operations", function* () {
    const { m1, m2, op } = yield* stockJob;
    // m2 is closed on Tuesday 2033-03-08.
    yield* insert("calendar_days", { machineCode: m2, day: "2033-03-08", hours: 0 });

    // Saturday snaps past the catch-up Monday to Tuesday; m2 (Friday) moves after it,
    // skipping its closed Tuesday.
    const ops = yield* rpc.planOperation({
      operationId: op(m1),
      plannedOn: day("2033-03-05"),
      sequenceOnDay: 2,
    });
    expect(ops).toMatchObject([
      { machineCode: m1, plannedOn: "2033-03-08", sequenceOnDay: 2 },
      { machineCode: m2, plannedOn: "2033-03-09" },
    ]);

    // A locked operation stays put.
    yield* rpc.planOperation({ operationId: op(m2), plannedOn: day("2033-03-09"), lock: true });
    const locked = yield* rpc.planOperation({ operationId: op(m1), plannedOn: day("2033-03-14") });
    expect(locked.find((o) => o.machineCode === m2)!.plannedOn).toBe("2033-03-09");
  });

  it("shows a machine schedule with hours and capacity", function* () {
    const { m1, woNo } = yield* stockJob;
    yield* insert("calendar_days", { machineCode: m1, day: "2033-03-04", hours: 4 });
    const schedule = yield* rpc.machineSchedule({
      machineCode: m1,
      from: day("2033-03-03"),
      to: day("2033-03-06"),
    });
    expect(schedule.operations).toMatchObject([
      {
        woNo,
        plannedOn: "2033-03-03",
        estimatedHours: 2.5,
        remainingQty: 1000,
        late: false,
      },
    ]);
    expect(schedule.days).toMatchObject([
      { day: "2033-03-03", operationCount: 1, plannedHours: 2.5, capacityHours: 9.5 },
      { day: "2033-03-04", operationCount: 0, plannedHours: 0, capacityHours: 4 },
      { day: "2033-03-05", operationCount: 0, plannedHours: 0, capacityHours: 0 },
      { day: "2033-03-06", operationCount: 0, plannedHours: 0, capacityHours: 0 },
    ]);

    yield* rpc
      .machineSchedule({ machineCode: m1, from: day("2033-01-01"), to: day("2033-12-31") })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("books production, receives finished stock and corrects bookings", function* () {
    const { m1, woNo, op, partId, operatorCode, reload } = yield* stockJob;

    const booking = yield* rpc.bookProduction({
      operationId: op(m1),
      goodQty: 600,
      scrapQty: 10,
      setupHours: 0.5,
      runHours: 1.25,
      operatorCode,
      idempotencyKey: `zz-${zz()}`,
    });
    expect(booking).toMatchObject({ goodQty: 600, operatorCode });
    expect(yield* reload).toMatchObject({
      status: "in_progress",
      operations: [{ bookedQty: 600, scrappedQty: 10, remainingQty: 390, runHours: 1.25 }, {}],
    });

    yield* rpc
      .bookProduction({ operationId: op(m1), goodQty: 0, operatorCode })
      .pipe(refusedAs("ValidationFailed"));
    const receipt = yield* rpc.bookToStock({
      woNo,
      quantity: 500,
      pallets: [{ quantity: 300 }, { quantity: 200 }],
      notes: "First run",
      idempotencyKey: `zz-${zz()}`,
    });
    expect(receipt).toMatchObject({ woNo, quantity: 500, notes: "First run" });
    expect(receipt.palletIds).toHaveLength(2);
    const pallets = yield* sql`
      SELECT quantity::float8 AS quantity, part_id AS "partId", works_order_no AS "woNo"
      FROM pallets WHERE id IN (${receipt.palletIds[0]!}, ${receipt.palletIds[1]!})
      ORDER BY id
    `;
    // A stock job's stock is free stock: its pallets are not allocated to the job.
    expect(pallets).toEqual([
      { quantity: 300, partId, woNo: null },
      { quantity: 200, partId, woNo: null },
    ]);
    const current = yield* reload;
    expect(current).toMatchObject({
      bookedToStockQty: 500,
      receipts: [{ id: receipt.id }],
      pallets: [{ producedQty: 300 }, { producedQty: 200 }],
    });
    expect(current.bookings).toHaveLength(1);
    expect(yield* sql`SELECT created_by FROM job_receipts WHERE id = ${receipt.id}`).toMatchObject([
      { created_by: testUser.id },
    ]);

    // Corrections are new rows with deltas; totals never go negative.
    const correction = yield* rpc.correctBooking({
      bookingId: booking.id,
      goodQty: -100,
      notes: "Miscounted",
    });
    expect(correction).toMatchObject({
      correctsId: booking.id,
      goodQty: -100,
      // It names no operator: it says who made it.
      operatorCode: null,
      correctedBy: testUser.name,
    });
    expect(booking.correctedBy).toBeNull();
    yield* rpc
      .correctBooking({ bookingId: booking.id, goodQty: -1000 })
      .pipe(refusedAs("ValidationFailed"));

    for (const filter of [{ woNo }, { machineCode: m1 }]) {
      const listed = yield* rpc.listBookings(filter);
      expect(listed.map((b) => b.id).sort()).toEqual([booking.id, correction.id].sort());
    }
    expect((yield* reload).operations).toMatchObject([{ bookedQty: 500 }, {}]);

    // Jobs with bookings cannot be cancelled; completing closes every operation.
    yield* rpc.cancelWorksOrder({ woNo }).pipe(refusedAs("InvalidState"));
    const completed = yield* rpc.completeWorksOrder({ woNo });
    expect(completed.status).toBe("complete");
    expect(completed.completedAt).not.toBeNull();
    expect(completed.operations.every((o) => o.completedAt !== null)).toBe(true);
    // Finished stock still comes off a complete job; a stock job keeps it on completion.
    yield* rpc.bookToStock({ woNo, quantity: 1 });
    const again = yield* rpc.completeWorksOrder({ woNo });
    expect(again).toMatchObject({ onHandQty: 501, leftovers: [] });
  });

  it("issues board to a job and takes returns", function* () {
    const { woNo, reload } = yield* stockJob;
    const { palletId } = yield* boardPallet(400);
    const pallet = StockLedger.use((ledger) => ledger.lockPallet(palletId));
    const [issued] = yield* rpc.issueMaterial({ woNo, palletId, quantity: 150 });
    expect(issued).toMatchObject({ quantity: 150, unitCost: 3.22, returnableQty: 150 });
    expect((yield* pallet).quantity).toBe(250);

    yield* rpc
      .issueMaterial({ woNo, palletId, quantity: 251 })
      .pipe(refusedAs("InsufficientStock"));
    expect(yield* reload).toMatchObject({ issuedQty: 150, status: "in_progress" });

    const returned = yield* rpc.reverseMaterialIssue({ issueId: issued!.id, quantity: 50 });
    expect(returned).toMatchObject({ quantity: -50, reversalOf: issued!.id });
    expect((yield* pallet).quantity).toBe(300);
    yield* rpc
      .reverseMaterialIssue({ issueId: issued!.id, quantity: 200 })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc.reverseMaterialIssue({ issueId: issued!.id });
    yield* rpc.reverseMaterialIssue({ issueId: issued!.id }).pipe(refusedAs("InvalidState"));

    expect(yield* reload).toMatchObject({
      issuedQty: 0,
      materialIssues: [{ quantity: 150 }, { quantity: -50 }, { quantity: -100 }],
    });
    expect((yield* pallet).quantity).toBe(400);

    // Material went to the job, so it cannot be cancelled.
    yield* rpc.cancelWorksOrder({ woNo }).pipe(refusedAs("InvalidState"));
  });

  it("lets the shop floor book a job but not plan or change it", function* () {
    const { woNo, m1, m2, op, operatorCode, reload } = yield* stockJob;
    const shopfloor = asRoles(["shopfloor"]);
    const refusedEdit = <A, E, R>(call: Effect.Effect<A, E, R>) =>
      call.pipe(shopfloor, refusedAs("Forbidden", { permission: "production.edit" }));

    // Bookings, corrections, board issued, stock received and operations ticked off.
    const booking = yield* rpc
      .bookProduction({ operationId: op(m1), goodQty: 400, operatorCode })
      .pipe(shopfloor);
    expect(booking.goodQty).toBe(400);
    yield* rpc.correctBooking({ bookingId: booking.id, goodQty: -10 }).pipe(shopfloor);
    const { palletId } = yield* boardPallet(100);
    yield* rpc.issueMaterial({ woNo, palletId, quantity: 40 }).pipe(shopfloor);
    yield* rpc.bookToStock({ woNo, quantity: 300 }).pipe(shopfloor);
    const completed = yield* rpc.completeOperation({ operationId: op(m1) }).pipe(shopfloor);
    expect(completed.completedAt).not.toBeNull();
    const seen = yield* reload.pipe(shopfloor);
    expect(seen.operations).toMatchObject([{ bookedQty: 390 }, {}]);

    // Planning and changing the job are the planners'.
    const operationId = op(m2);
    yield* refusedEdit(rpc.planOperation({ operationId, plannedOn: day("2033-03-07") }));
    yield* refusedEdit(rpc.moveOperation({ operationId, plannedOn: day("2033-03-07") }));
    yield* refusedEdit(rpc.unplanOperation({ operationId }));
    yield* refusedEdit(rpc.updateJobOperation({ operationId, operators: 3 }));
    yield* refusedEdit(rpc.updateWorksOrder({ woNo, jobNotes: "Nope" }));
    yield* refusedEdit(rpc.markJobSheetPrinted({ woNo }));
    yield* refusedEdit(rpc.completeWorksOrder({ woNo }));
  });

  it("refuses bookings from read-only staff", function* () {
    const { woNo, m1, op, operatorCode, reload } = yield* stockJob;
    const readonly = asRoles(["readonly"]);
    expect((yield* reload.pipe(readonly)).woNo).toBe(woNo);
    yield* rpc.listBookings({ woNo }).pipe(readonly);

    const refusedBooking = refusedAs("Forbidden", { permission: "production.book" });
    const operationId = op(m1);
    yield* rpc
      .bookProduction({ operationId, goodQty: 10, operatorCode })
      .pipe(readonly, refusedBooking);
    yield* rpc.bookToStock({ woNo, quantity: 10 }).pipe(readonly, refusedBooking);
    yield* rpc.completeOperation({ operationId }).pipe(readonly, refusedBooking);
    expect((yield* reload).bookings).toHaveLength(0);
  });

  it("blanks the costs of issued material and received stock without costs.view", function* () {
    const { woNo, reload } = yield* stockJob;
    const { palletId } = yield* boardPallet(100);
    const shopfloor = asRoles(["shopfloor"]);

    const [issued] = yield* rpc.issueMaterial({ woNo, palletId, quantity: 40 }).pipe(shopfloor);
    expect(issued).toMatchObject({ quantity: 40, unitCost: null });
    const returned = yield* rpc
      .reverseMaterialIssue({ issueId: issued!.id, quantity: 10 })
      .pipe(shopfloor);
    expect(returned).toMatchObject({ quantity: -10, unitCost: null });
    const receipt = yield* rpc.bookToStock({ woNo, quantity: 200 }).pipe(shopfloor);
    expect(receipt.unitCost).toBeNull();

    // The production office sees the job without costs too; costs.view sees them.
    for (const role of ["production", "readonly", "shopfloor"] as const) {
      expect(yield* reload.pipe(asRoles([role])), role).toMatchObject({
        materialIssues: [{ unitCost: null }, { unitCost: null }],
        receipts: [{ unitCost: null }],
      });
    }
    expect(yield* reload.pipe(asRoles(["purchasing"]))).toMatchObject({
      materialIssues: [{ unitCost: 3.22 }, { unitCost: 3.22 }],
      // A stock job has no order line, so its stock goes in at the spec's cost for 1000.
      receipts: [{ unitCost: 1 }],
    });
  });

  it("changes a step's operation, setup, speed and crew, and its hours follow", function* () {
    const { m1, m2, step, op, operatorCode, reload } = yield* stockJob;
    const operationCode = yield* fixtures.referenceCode("operation_code", zz("OP"));

    const figures = { operationCode, setupMinutes: 45, runSpeed: 500, operators: 3 };
    const edited = yield* rpc.updateJobOperation({ operationId: op(m2), ...figures });
    expect(edited).toMatchObject({
      machineCode: m2,
      ...figures,
      // The step stays on its day with its quantity: only its hours move.
      plannedOn: "2033-03-04",
      plannedQty: 1000,
      // 45 min setup + 1000 at 500/h x crew 3.
      estimatedHours: 6.75,
    });
    // The other step keeps its own figures.
    expect((yield* reload).operations.find((o) => o.machineCode === m1)).toMatchObject({
      operationCode: step(m1).operationCode,
      setupMinutes: 30,
      runSpeed: 1000,
      operators: 2,
      estimatedHours: 2.5,
    });

    // One figure on its own leaves the rest as they were.
    const crew = yield* rpc.updateJobOperation({ operationId: op(m2), operators: 1 });
    expect(crew).toMatchObject({ ...figures, operators: 1 });
    const cleared = yield* rpc.updateJobOperation({ operationId: op(m2), operationCode: null });
    expect(cleared.operationCode).toBeNull();

    yield* rpc
      .updateJobOperation({ operationId: op(m2), operationCode: "ZZNOPE" })
      .pipe(refusedAs("UnknownReference"));

    // Once work is booked on a step its figures stay: booked time is costed with them.
    const operationId = op(m1);
    yield* rpc.bookProduction({ operationId, goodQty: 5, operatorCode });
    for (const change of [
      { operators: 4 },
      { runSpeed: 800 },
      { setupMinutes: 10 },
      { operationCode },
    ]) {
      yield* rpc.updateJobOperation({ operationId, ...change }).pipe(
        refusedAs("InvalidState", {
          message: "an operation with bookings keeps its operation, setup, speed and crew",
        }),
      );
    }
    // Sending what the step already has changes nothing and is not refused.
    const same = yield* rpc.updateJobOperation({ operationId, operators: 2 });
    expect(same.operators).toBe(2);

    // A step ticked complete on a job still open stays as it is too.
    yield* rpc.completeOperation({ operationId });
    yield* rpc
      .updateJobOperation({ operationId, plannedQty: 900 })
      .pipe(refusedAs("InvalidState", { message: "operation is complete" }));
    const fresh = yield* stockJob;
    yield* rpc.cancelWorksOrder({ woNo: fresh.woNo });
    yield* rpc
      .updateJobOperation({ operationId: fresh.op(fresh.m1), runSpeed: 800 })
      .pipe(refusedAs("InvalidState"));
  });

  it("edits a job's routing and cancels an untouched job", function* () {
    const { m1, woNo, op, operatorCode, reload } = yield* stockJob;
    const m3 = yield* fixtures.machine();

    const added = yield* rpc.addJobOperation({
      woNo,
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
    yield* rpc.addJobOperation({ woNo, seq: 25, machineCode: m3 }).pipe(refusedAs("AlreadyExists"));

    const change = { machineCode: m1, setupMinutes: 15 };
    expect(yield* rpc.updateJobOperation({ operationId: added.id, ...change })).toMatchObject(
      change,
    );

    const operationId = op(m1);
    yield* rpc.bookProduction({ operationId, goodQty: 5, operatorCode });
    yield* rpc.updateJobOperation({ operationId, machineCode: m3 }).pipe(refusedAs("InvalidState"));
    yield* rpc.deleteJobOperation({ operationId }).pipe(refusedAs("InvalidState"));

    yield* rpc.deleteJobOperation({ operationId: added.id });
    expect((yield* reload).operations).toMatchObject([{ seq: 20 }, { seq: 30 }]);

    // A fresh job with nothing booked can be cancelled, and then refuses bookings.
    const fresh = yield* stockJob;
    const cancelled = yield* rpc.cancelWorksOrder({ woNo: fresh.woNo });
    expect(cancelled.status).toBe("cancelled");
    yield* rpc
      .bookProduction({ operationId: fresh.op(fresh.m1), goodQty: 1, operatorCode })
      .pipe(refusedAs("InvalidState"));
  });

  it("prints the item's hand holes and packing on the job sheet", function* () {
    const { setSpec, jobSheet } = yield* stockJob;
    const packing = {
      palletQtyFixed: true,
      labelsPerPallet: 2,
      straps: 4,
      maxPalletHeight16ths: 768,
      overhang: true,
      shrinkWrap: true,
      shroud: "base",
    };
    yield* setSpec({ handHoles: "slits", ...packing });
    const sheet = yield* jobSheet;
    expect([sheet.handHoles, sheet.packing]).toEqual(["slits", packing]);
  });

  it("prints a second component's blank and its sheets on the job sheet", function* () {
    const { setSpec, jobSheet } = yield* stockJob;
    expect((yield* jobSheet).secondComponent).toBeNull();
    // A 10" x 30" second blank, three out across: 1,000 boxes take 334 sheets of it.
    yield* setSpec({ blank2Width16ths: 160, blank2Length16ths: 480, numberOutDeckle2: 3 });
    expect((yield* jobSheet).secondComponent).toEqual({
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
  });

  it("prints a job sheet with the item, board, scores and route", function* () {
    const { customerCode, m1, m2, woNo, setSpec, jobSheet } = yield* stockJob;
    const grade = zz("ECT");
    const board = yield* fixtures.boardPart(grade, 244, 1004);
    const dieRef = zz("D");
    const printRef = zz("P");
    // Two blanks out of the 15 1/4" x 62 3/4" stock sheet, with scores.
    yield* setSpec({
      stockBoardPartId: board.partId,
      numberOutDeckle: 2,
      millScores16ths: [34, 225, 34],
      crossScores16ths: [20, 194, 162, 194, 166],
      jobNotes: "Spec note",
      dieRef,
      printed: true,
      printRef,
    });
    yield* insert("tooling", { kind: "die", number: dieRef, location: "B-12" });

    expect(yield* jobSheet).toMatchObject({
      woNo,
      customerCode,
      orderNo: null,
      quantity: 1000,
      docketType: "box",
      length16ths: 192,
      width16ths: 160,
      depth16ths: 128,
      blankWidth16ths: 293,
      blankLength16ths: 736,
      millScores16ths: [34, 225, 34],
      crossScores16ths: [20, 194, 162, 194, 166],
      // Where the die is kept, from the tool locations; the plate's place is not recorded.
      dieRef,
      dieLocation: "B-12",
      printed: true,
      printRef,
      plateLocation: null,
      jobNotes: "Test job",
      jobSheetPrintedAt: null,
      board: {
        source: "stock",
        partNo: `${grade}-0244x1004`,
        sheetDeckle16ths: 244,
        sheetChop16ths: 1004,
        numberUp: 2,
        sheetsRequired: 500,
      },
      operations: [
        { seq: 20, machineCode: m1, plannedOn: "2033-03-03" },
        { seq: 30, machineCode: m2, plannedOn: "2033-03-04" },
      ],
    });

    yield* rpc.getJobSheet({ woNo: 999_999_998 }).pipe(refusedAs("NotFound"));

    // The shop floor gets the customer's name, not its address or phone (docs/auth.md).
    yield* update(
      "customers",
      { code: customerCode },
      { addressLines: ["9 ZZ Account St"], city: "Zedton", phone: "604-555-0100" },
    );
    const floor = yield* jobSheet.pipe(asRoles(["shopfloor"]));
    expect(floor.customerCode).toBe(customerCode);
    expect(floor.invoiceAddress).toMatchObject({
      name: floor.customerName,
      lines: [],
      city: "",
      phone: "",
    });
    const office = yield* jobSheet.pipe(asRoles(["production"]));
    expect(office.invoiceAddress).toMatchObject({
      lines: ["9 ZZ Account St"],
      city: "Zedton",
      phone: "604-555-0100",
    });
  });

  it("prints the sheet ordered for the job before the stock sheet", function* () {
    const { setSpec, jobSheet } = yield* stockJob;
    const board = yield* fixtures.boardPart(zz("ECT"), 244, 1004);
    // 11" pads 4 × 7 on a 48" × 80" sheet: 1,000 ÷ 28 = 36 sheets.
    yield* setSpec({
      stockBoardPartId: board.partId,
      blankWidth16ths: 176,
      blankLength16ths: 176,
      numberOutDeckle: 4,
      numberOutChop: 7,
      sheetDeckle16ths: 768,
      sheetChop16ths: 1280,
    });
    expect((yield* jobSheet).board).toMatchObject({
      sheetDeckle16ths: 768,
      sheetChop16ths: 1280,
      numberUp: 28,
      sheetsRequired: 36,
      // 36 sheets of 48" x 80": 960 ft².
      msf: 0.96,
    });
    // No ordered sheet: the stock sheet.
    yield* setSpec({ sheetDeckle16ths: 0, sheetChop16ths: 0 });
    expect((yield* jobSheet).board).toMatchObject({
      sheetDeckle16ths: 244,
      sheetChop16ths: 1004,
      sheetsRequired: 36,
    });
  });

  it("counts a two-piece box's blanks from its style's components, not its words", function* () {
    const { setSpec, jobSheet, reload } = yield* stockJob;
    const board = yield* fixtures.boardPart(zz("ECT"), 768, 1280);
    // A style whose name says two-piece but has no components is one piece...
    const worded = yield* newStyle("ZZ RSC 2-piece");
    // ...and one whose first component is two of a half box is two-piece.
    const halves = yield* newStyle("ZZ shipper", [{ description: "Half box", quantity: 2 }]);

    yield* setSpec({
      styleId: worded,
      stockBoardPartId: board.partId,
      numberOutDeckle: 2,
      numberOutChop: 1,
    });
    expect(yield* jobSheet).toMatchObject({ piecesPerBox: 1, board: { sheetsRequired: 500 } });
    expect((yield* reload).boardRequiredQty).toBe(500);
    expect(yield* demandFor(board.partId)).toBe(500);

    // 1,000 boxes of two half-blanks, 2 up: 1,000 sheets on the sheet, the job and the stock.
    yield* setSpec({ styleId: halves });
    expect(yield* jobSheet).toMatchObject({ piecesPerBox: 2, board: { sheetsRequired: 1000 } });
    expect((yield* reload).boardRequiredQty).toBe(1000);
    expect(yield* demandFor(board.partId)).toBe(1000);
  });

  it("counts a second component's sheets on the job's board and its board demand", function* () {
    const { woNo, setSpec, jobSheet, reload } = yield* stockJob;
    const { literal } = yield* SqlClient.SqlClient;
    const tray = yield* fixtures.boardPart(zz("ECT"), 768, 1280);
    // The second component's 12 1/2" x 18 3/4" blank, 3 x 2 out: a 37 1/2" sheet square.
    const lid = yield* insert("parts", {
      partNo: zz("C2"),
      kind: "board",
      materialId: tray.materialId,
      deckle16ths: 600,
      chop16ths: 600,
      isStockBoard: true,
    });
    // Another grade's sheet of the same size is not the second component's.
    const other = yield* fixtures.boardPart(zz("OT"), 600, 600);
    yield* setSpec({
      styleId: yield* newStyle("ZZ tray and lid", [
        { description: "Tray", quantity: 1 },
        { description: "Lid insert", quantity: 2 },
      ]),
      stockBoardPartId: tray.partId,
      numberOutDeckle: 2,
      numberOutChop: 1,
      blank2Width16ths: 200,
      blank2Length16ths: 300,
      numberOutDeckle2: 3,
      numberOutChop2: 2,
    });

    // 1,000 boxes: 500 sheets of the tray, 2 up; 2,000 lid inserts 6 up are 334 sheets.
    expect(yield* jobSheet).toMatchObject({
      board: { sheetsRequired: 500 },
      secondComponent: { sheetsRequired: 334 },
    });
    expect((yield* reload).boardRequiredQty).toBe(834);
    const planned = yield* sql`
      SELECT (${literal(JOB_BOARD_JSON)} ->> 'sheetsRequired')::int AS sheets
      FROM works_orders w ${literal(WORKS_ORDER_JOINS)} WHERE w.wo_no = ${woNo}
    `;
    expect(planned).toEqual([{ sheets: 834 }]);
    expect(yield* demandFor(tray.partId)).toBe(500);
    expect(yield* demandFor(lid)).toBe(334);
    expect(yield* demandFor(other.partId)).toBe(0);

    // Sheets of the second component's size issued to the job come off its demand only.
    const palletId = yield* insert("pallets", { partId: lid, quantity: 0 });
    yield* insert("material_issues", { woNo, palletId, partId: lid, quantity: 100 });
    expect(yield* demandFor(tray.partId)).toBe(500);
    expect(yield* demandFor(lid)).toBe(234);
  });

  it("prints a laminated job's inner sleeve, cut to the outer's scores", function* () {
    const { partId, specVersionId, m1, m2 } = yield* newItem({ machines: 2 });
    const setSpec = (columns: Columns) => update("spec_versions", { id: specVersionId }, columns);
    const sleeveGrade = zz("SL");
    const sleeveBoard = yield* fixtures.boardPart(sleeveGrade, 240, 740);
    // The blank is 293 × 736: flap, depth, flap across; glue tab and four panels around.
    yield* setSpec({
      innerSleeve: true,
      innerStockBoardPartId: sleeveBoard.partId,
      millScores16ths: [34, 225, 34],
      crossScores16ths: [20, 194, 162, 194, 166],
    });
    // The first step makes the sleeve; the job copies which piece each step makes.
    yield* update("spec_route_ops", { specVersionId, machineCode: m1 }, { piece: "inner" });
    const { woNo } = yield* rpc.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: day("2033-03-03"),
    });
    const jobSheet = rpc.getJobSheet({ woNo });
    expect(yield* jobSheet).toMatchObject({
      docketType: "laminated",
      operations: [
        { machineCode: m1, piece: "inner" },
        { machineCode: m2, piece: "outer" },
      ],
      innerSleeve: {
        board: {
          source: "stock",
          partNo: `${sleeveGrade}-0240x0740`,
          sheetDeckle16ths: 240,
          sheetChop16ths: 740,
          numberUp: 1,
          sheetsRequired: 1000,
        },
        blankWidth16ths: 0,
        blankLength16ths: 0,
        crossScores16ths: [],
      },
    });

    // A bigger stock sheet takes 2 across and 2 down: a quarter of the sheets.
    const big = yield* fixtures.boardPart(zz("SL"), 480, 1480);
    yield* setSpec({ innerStockBoardPartId: big.partId });
    expect((yield* jobSheet).innerSleeve?.board).toMatchObject({
      numberUp: 4,
      sheetsRequired: 250,
    });

    // A sleeve of its own size (a won quote's inner piece): the job sheet carries it.
    yield* setSpec({
      innerBlankWidth16ths: 208,
      innerBlankLength16ths: 672,
      innerCrossScores16ths: [24, 176, 160, 176, 136],
    });
    expect((yield* jobSheet).innerSleeve).toMatchObject({
      blankWidth16ths: 208,
      blankLength16ths: 672,
      crossScores16ths: [24, 176, 160, 176, 136],
    });

    // A plain box has no sleeve.
    const plain = yield* stockJob;
    expect(yield* plain.jobSheet).toMatchObject({
      innerSleeve: null,
      operations: [{ piece: "outer" }, { piece: "outer" }],
    });
  });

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
