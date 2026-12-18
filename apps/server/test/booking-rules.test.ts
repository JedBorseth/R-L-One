import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs, ReferenceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

/**
 * The booking rules from the owner's go-live questionnaire (2026-12-14): downtime and waste
 * reasons (P4), an operator on every booking (P5), damaged/short sheets and substitute board
 * on issue (P7), no booking before board is issued and the last operation completing the
 * job (P8), and the order line closing when a job completes with stock on hand (P11).
 */

const Rows = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownEffect(Schema.Array(schema));
const decodeIds = Rows(Schema.Struct({ id: Schema.Int }));

/**
 * A job for 1000 over two machines (m1, then m2); `board` names a stock sheet on its spec. Its
 * job sheet is printed, which loads m1, unless `printed` is false.
 */
const newJob = (options: { board?: boolean; order?: boolean; printed?: boolean } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const board = yield* fixtures.boardPart();
    if (options.board) {
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${board.partId}
        WHERE id = ${spec.specVersionId}
      `;
    }
    let woNo: number;
    let lineId: number | null = null;
    let orderNo: number | null = null;
    if (options.order) {
      orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1')
      `;
      const [line] = yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 1.5, 'EAC', 0.5,
                '2033-03-03'::date)
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      lineId = line!.id;
      woNo = orderNo * 100 + 1;
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${woNo}, ${lineId}, ${partId}, 1000, '2033-03-03')
      `;
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
        VALUES (${woNo}, 20, ${m1}, 1000), (${woNo}, 30, ${m2}, 1000)
      `;
    } else {
      const created = yield* client.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: "2033-03-03" as IsoDate,
      });
      woNo = created.woNo;
    }
    if (options.printed !== false) yield* client.markJobSheetPrinted({ woNo });
    const job = yield* client.getWorksOrder({ woNo });
    const op = (code: string) => job.operations.find((o) => o.machineCode === code)!;
    const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
    return { client, job, woNo, op, m1, m2, partId, board, operatorCode, lineId, orderNo };
  }).pipe(Effect.orDie);

const boardPallet = (partId: number, quantity = 600) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "adjustment",
      partId,
      quantity,
      unitCost: 3.22,
      reference: "test board",
    });
  });

layer(testLayer(Layer.mergeAll(ProductionHandlers, ReferenceHandlers)))("booking rules", (it) => {
  it.effect("seeds the owner's downtime and waste reasons as editable codes", () =>
    Effect.gen(function* () {
      const reference = yield* RpcTest.makeClient(ReferenceRpcs);
      const downtime = yield* reference.listReferenceCodes({ kind: "downtime_reason" });
      expect(downtime.slice(0, 3).map((c) => c.description)).toEqual([
        "Waiting for forklift",
        "Machine issues",
        "Other",
      ]);
      const waste = yield* reference.listReferenceCodes({ kind: "waste_reason" });
      expect(waste.slice(0, 4).map((c) => c.description)).toEqual([
        "Damaged by supplier",
        "Damaged by R&L",
        "Set-up",
        "Other",
      ]);
    }),
  );

  it.effect("names the operator and takes optional downtime and waste reasons", () =>
    Effect.gen(function* () {
      const { client, op, m1, operatorCode } = yield* newJob();
      const unknown = yield* client
        .bookProduction({ operationId: op(m1).id, goodQty: 10, operatorCode: "ZZNOBODY" })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({ _tag: "UnknownReference", field: "operatorCode" });

      // Reasons are not always needed.
      const plain = yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 10,
        scrapQty: 2,
        downHours: 0.5,
        operatorCode,
      });
      expect([plain.downtimeReasonCode, plain.wasteReasonCode]).toEqual([null, null]);

      const reasoned = yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 10,
        scrapQty: 3,
        downHours: 0.25,
        downtimeReasonCode: "FORKLIFT",
        wasteReasonCode: "SUPPLIER",
        operatorCode,
      });
      expect([reasoned.downtimeReasonCode, reasoned.wasteReasonCode]).toEqual([
        "FORKLIFT",
        "SUPPLIER",
      ]);

      const noDowntime = yield* client
        .bookProduction({
          operationId: op(m1).id,
          goodQty: 10,
          downtimeReasonCode: "MACHINE",
          operatorCode,
        })
        .pipe(Effect.flip);
      expect(noDowntime._tag).toBe("ValidationFailed");
      const noScrap = yield* client
        .bookProduction({
          operationId: op(m1).id,
          goodQty: 10,
          wasteReasonCode: "SETUP",
          operatorCode,
        })
        .pipe(Effect.flip);
      expect(noScrap._tag).toBe("ValidationFailed");
      const badReason = yield* client
        .bookProduction({
          operationId: op(m1).id,
          goodQty: 10,
          scrapQty: 1,
          wasteReasonCode: "FORKLIFT",
          operatorCode,
        })
        .pipe(Effect.flip);
      expect(badReason).toMatchObject({ _tag: "UnknownReference", field: "wasteReasonCode" });

      // The database refuses a new booking with no operator; corrections carry none.
      const sql = yield* SqlClient.SqlClient;
      const raw = yield* sql`
        INSERT INTO production_bookings (job_operation_id, good_qty) VALUES (${op(m1).id}, 1)
      `.pipe(Effect.flip);
      expect(raw._tag).toBe("SqlError");
      const correction = yield* client.correctBooking({ bookingId: plain.id, goodQty: -1 });
      expect(correction.operatorCode).toBeNull();
    }),
  );

  it.effect("refuses bookings until board is issued to a job whose item names one", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, board, operatorCode, job } = yield* newJob({ board: true });
      expect([job.needsBoard, job.boardPartId, job.boardIssuedQty]).toEqual([
        true,
        board.partId,
        0,
      ]);
      const early = yield* client
        .bookProduction({ operationId: op(m1).id, setupHours: 0.5, goodQty: 0, operatorCode })
        .pipe(Effect.flip);
      expect(early).toMatchObject({ _tag: "InvalidState", entity: "WorksOrder" });

      const palletId = yield* boardPallet(board.partId);
      const [issue] = yield* client.issueMaterial({ woNo, palletId, quantity: 500 });
      expect(issue!.substitute).toBe(false);
      yield* client.bookProduction({ operationId: op(m1).id, goodQty: 100, operatorCode });

      // Returning all the board stops booking again.
      yield* client.reverseMaterialIssue({ issueId: issue!.id });
      const returned = yield* client
        .bookProduction({ operationId: op(m1).id, goodQty: 100, operatorCode })
        .pipe(Effect.flip);
      expect(returned._tag).toBe("InvalidState");

      // A job brought over from OrderlineBOX had its board issued there.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
        ON CONFLICT (id) DO NOTHING
      `;
      yield* sql`UPDATE works_orders SET created_by = ${IMPORT_USER.id} WHERE wo_no = ${woNo}`;
      yield* client.bookProduction({ operationId: op(m1).id, goodQty: 100, operatorCode });

      // A spec with no board (bought in, labour only) needs none.
      const labour = yield* newJob();
      expect(labour.job.needsBoard).toBe(false);
      yield* labour.client.bookProduction({
        operationId: labour.op(labour.m1).id,
        goodQty: 5,
        operatorCode: labour.operatorCode,
      });
    }),
  );

  it.effect("refuses a booking until the job sheet is printed and the step is loaded", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, m2, operatorCode } = yield* newJob({ printed: false });
      const book = (machine: string, goodQty: number) =>
        client.bookProduction({ operationId: op(machine).id, goodQty, operatorCode });

      // WORKS DOCUMENTS HAVE NOT BEEN PRINTED: not even time on the first step.
      const unprinted = yield* client
        .bookProduction({ operationId: op(m1).id, goodQty: 0, setupHours: 0.5, operatorCode })
        .pipe(Effect.flip);
      expect(unprinted).toMatchObject({
        _tag: "NotBookable",
        reason: "sheet_not_printed",
        woNo,
        seq: 20,
        machineCode: m1,
      });

      // Printing loads the first step only: OPERATION IS NOT LOADED on the second.
      yield* client.markJobSheetPrinted({ woNo });
      const notLoaded = yield* book(m2, 10).pipe(Effect.flip);
      expect(notLoaded).toMatchObject({
        _tag: "NotBookable",
        reason: "not_loaded",
        seq: 30,
        machineCode: m2,
        previousMachineCode: m1,
      });

      // Scrap alone on the first step loads nothing; good does.
      yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 0,
        scrapQty: 5,
        operatorCode,
      });
      expect((yield* book(m2, 10).pipe(Effect.flip))._tag).toBe("NotBookable");
      yield* book(m1, 300);
      const second = yield* book(m2, 10);
      expect(second.goodQty).toBe(10);
      const job = yield* client.getWorksOrder({ woNo });
      expect(job.operations.map((o) => [o.seq, o.loadedQty, o.bookedQty])).toEqual([
        [20, 1000, 300],
        [30, 300, 10],
      ]);
      expect(job.bookings).toHaveLength(3);

      // A batch line refused for it says why and the others still book.
      const other = yield* newJob({ printed: false });
      const lines = yield* client.bookProductionBatch({
        bookings: [
          { operationId: other.op(other.m1).id, goodQty: 5, operatorCode },
          { operationId: op(m2).id, goodQty: 5, operatorCode },
        ],
      });
      expect(lines.map((l) => l.booking === null)).toEqual([true, false]);
      expect(lines[0]!.error).toContain("job sheet has not been printed");
    }),
  );

  it.effect("completes the job when its last operation is booked complete", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, m2, operatorCode } = yield* newJob();
      // Ticking an earlier operation complete leaves the job open.
      yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 400,
        operatorCode,
        completeOperation: true,
      });
      let job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("in_progress");
      expect(job.operations.map((o) => o.completedAt !== null)).toEqual([true, false]);

      // A part-run of the last operation, or one kept open, does not complete it.
      yield* client.bookProduction({ operationId: op(m2).id, goodQty: 600, operatorCode });
      yield* client.bookProduction({
        operationId: op(m2).id,
        goodQty: 400,
        operatorCode,
        completeOperation: false,
      });
      job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("in_progress");

      // Explicitly ticking it complete completes the job.
      yield* client.bookProduction({
        operationId: op(m2).id,
        goodQty: 0,
        runHours: 0.25,
        operatorCode,
        completeOperation: true,
      });
      job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("complete");
      expect(job.completedAt).not.toBeNull();
      expect(job.operations.every((o) => o.completedAt !== null)).toBe(true);

      // Reaching the planned quantity on the last operation completes the job by itself.
      const other = yield* newJob();
      for (const machine of [other.m1, other.m2]) {
        yield* other.client.bookProduction({
          operationId: other.op(machine).id,
          goodQty: 1000,
          operatorCode: other.operatorCode,
        });
      }
      const done = yield* other.client.getWorksOrder({ woNo: other.woNo });
      expect(done.status).toBe("complete");
      expect(done.operations.every((o) => o.completedAt !== null)).toBe(true);
      // Its finished stock still comes off after.
      const receipt = yield* other.client.bookToStock({ woNo: other.woNo, quantity: 1000 });
      expect(receipt.quantity).toBe(1000);
    }),
  );

  it.effect("completes the job when its last operation is ticked complete", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, m2 } = yield* newJob();
      // Ticking an earlier operation leaves the job open.
      yield* client.completeOperation({ operationId: op(m1).id });
      let job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("open");
      expect(job.operations.map((o) => o.completedAt !== null)).toEqual([true, false]);
      yield* client.completeOperation({ operationId: op(m1).id, complete: false });

      // Ticking the last one completes the job and every operation, as booking it would.
      yield* client.completeOperation({ operationId: op(m2).id });
      job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("complete");
      expect(job.completedAt).not.toBeNull();
      expect(job.operations.every((o) => o.completedAt !== null)).toBe(true);
      // A complete job's operations stay ticked.
      const reopen = yield* client
        .completeOperation({ operationId: op(m2).id, complete: false })
        .pipe(Effect.flip);
      expect(reopen._tag).toBe("InvalidState");
    }),
  );

  it.effect("books no finished stock until board is issued either", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob({ board: true });
      const early = yield* client.bookToStock({ woNo, quantity: 100 }).pipe(Effect.flip);
      expect(early._tag).toBe("InvalidState");
      expect((yield* client.getWorksOrder({ woNo })).receipts).toEqual([]);

      yield* client.issueMaterial({
        woNo,
        palletId: yield* boardPallet(board.partId),
        quantity: 100,
      });
      const receipt = yield* client.bookToStock({ woNo, quantity: 100 });
      expect(receipt.quantity).toBe(100);

      // A spec that names no board has none to wait for.
      const labour = yield* newJob();
      yield* labour.client.bookToStock({ woNo: labour.woNo, quantity: 100 });
    }),
  );

  it.effect("records damaged and short sheets and a substitute board on issue", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob({ board: true });
      const right = yield* boardPallet(board.partId);
      const [issued] = yield* client.issueMaterial({
        woNo,
        palletId: right,
        quantity: 480,
        damagedQty: 12,
        shortQty: 20,
        notes: "Crushed corner, pallet short",
      });
      expect(issued).toMatchObject({
        quantity: 480,
        damagedQty: 12,
        shortQty: 20,
        notes: "Crushed corner, pallet short",
        substitute: false,
      });
      expect((yield* (yield* StockLedger).lockPallet(right)).quantity).toBe(120);

      const tooDamaged = yield* client
        .issueMaterial({ woNo, palletId: right, quantity: 10, damagedQty: 11 })
        .pipe(Effect.flip);
      expect(tooDamaged._tag).toBe("ValidationFailed");

      // Another board stands in only when issued as a substitute, and is costed as itself.
      const other = yield* fixtures.boardPart();
      const otherPallet = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: other.partId,
        quantity: 100,
        unitCost: 4.1,
        reference: "test board",
      });
      const refused = yield* client
        .issueMaterial({ woNo, palletId: otherPallet, quantity: 50 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", entity: "Pallet" });
      const [substitute] = yield* client.issueMaterial({
        woNo,
        palletId: otherPallet,
        quantity: 50,
        substitute: true,
        notes: "Item board out of stock",
      });
      expect(substitute).toMatchObject({
        partId: other.partId,
        unitCost: 4.1,
        substitute: true,
      });
      const job = yield* client.getWorksOrder({ woNo });
      expect(job.boardIssuedQty).toBe(530);
    }),
  );

  it.effect("issues board from its stock as one, whatever pallet it sits on", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { client, woNo, board } = yield* newJob({ board: true });
      const other = yield* newJob();
      const older = yield* boardPallet(board.partId, 100);
      const newer = yield* boardPallet(board.partId, 400);
      const held = yield* boardPallet(board.partId, 50);
      yield* ledger.allocate(held, woNo, "test");
      const elsewhere = yield* boardPallet(board.partId, 900);
      yield* ledger.allocate(elsewhere, other.woNo, "test");

      // The job's own board first, then free board oldest first; never another job's.
      const key = `zz-${crypto.randomUUID()}`;
      const issued = yield* client.issueMaterial({
        woNo,
        partId: board.partId,
        quantity: 250,
        damagedQty: 5,
        notes: "Two pallets",
        idempotencyKey: key,
      });
      expect(issued.map((i) => [i.palletId, i.quantity, i.damagedQty, i.substitute])).toEqual([
        [held, 50, 5, false],
        [older, 100, 0, false],
        [newer, 100, 0, false],
      ]);
      expect(issued.map((i) => i.notes)).toEqual(["Two pallets", "", ""]);
      const retry = yield* client.issueMaterial({
        woNo,
        partId: board.partId,
        quantity: 250,
        idempotencyKey: key,
      });
      expect(retry.map((i) => i.id)).toEqual(issued.map((i) => i.id));
      expect((yield* ledger.lockPallet(newer)).quantity).toBe(300);
      expect((yield* client.getWorksOrder({ woNo })).boardIssuedQty).toBe(250);

      const short = yield* client
        .issueMaterial({ woNo, partId: board.partId, quantity: 301 })
        .pipe(Effect.flip);
      expect(short).toMatchObject({ _tag: "InsufficientStock", requested: 301, available: 300 });
      const both = yield* client
        .issueMaterial({ woNo, partId: board.partId, palletId: newer, quantity: 1 })
        .pipe(Effect.flip);
      expect(both._tag).toBe("ValidationFailed");

      // Other board is a substitute, and the job is costed with it.
      const swap = yield* fixtures.boardPart();
      yield* boardPallet(swap.partId, 100);
      const refused = yield* client
        .issueMaterial({ woNo, partId: swap.partId, quantity: 20 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", entity: "Part" });
      const [substitute] = yield* client.issueMaterial({
        woNo,
        partId: swap.partId,
        quantity: 20,
        substitute: true,
      });
      expect(substitute).toMatchObject({ partId: swap.partId, quantity: 20, substitute: true });
    }),
  );

  it.effect("clears only what the order doesn't need, and closes a line with nothing to ship", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;
      const { client, woNo, partId, lineId, orderNo } = yield* newJob({ order: true });
      const onPallet = (quantity: number) =>
        ledger.receive({
          type: "production_receipt",
          partId,
          quantity,
          unitCost: 0.5,
          reference: "test stock",
          worksOrderNo: woNo,
        });
      const figures = (j: typeof job) => [
        j.onHandQty,
        j.orderLineOutstandingQty,
        j.leftoverQty,
        j.orderLineStatus,
      ];
      // 1,050 made for an order of 1,000: 50 are left over, off the newest pallet.
      const first = yield* onPallet(800);
      const second = yield* onPallet(250);
      let job = yield* client.getWorksOrder({ woNo });
      expect(figures(job)).toEqual([1050, 1000, 50, "open"]);

      // With stock left over the caller says where it goes.
      const undecided = yield* client.completeWorksOrder({ woNo }).pipe(Effect.flip);
      expect(undecided._tag).toBe("ValidationFailed");

      job = yield* client.completeWorksOrder({ woNo, leftover: "waste" });
      expect(job.status).toBe("complete");
      expect(figures(job)).toEqual([1000, 1000, 0, "open"]);
      expect(job.leftovers.map((l) => [l.palletId, l.quantity, l.unitCost, l.disposition])).toEqual(
        [[second, 50, 0.5, "waste"]],
      );
      expect((yield* ledger.lockPallet(first)).quantity).toBe(800);

      // Once nothing is left to ship, closing the job out clears the rest and closes the line.
      yield* sql`UPDATE sales_order_lines SET despatched_qty = 1000 WHERE id = ${lineId}`;
      job = yield* client.completeWorksOrder({ woNo, leftover: "waste" });
      expect(figures(job)).toEqual([0, 0, 0, "complete"]);
      const [order] = yield* sql`SELECT status FROM sales_orders WHERE order_no = ${orderNo}`.pipe(
        Effect.flatMap(Rows(Schema.Struct({ status: Schema.String }))),
      );
      expect(order!.status).toBe("complete");

      // Completing again with nothing on hand changes nothing.
      const again = yield* client.completeWorksOrder({ woNo });
      expect(again.leftovers).toHaveLength(3);

      // Or the leftover goes to free stock, on a job its last booking already completed.
      const kept = yield* newJob({ order: true });
      for (const machine of [kept.m1, kept.m2]) {
        yield* kept.client.bookProduction({
          operationId: kept.op(machine).id,
          goodQty: 1000,
          operatorCode: kept.operatorCode,
        });
      }
      const receipt = yield* kept.client.bookToStock({ woNo: kept.woNo, quantity: 1040 });
      const before = yield* kept.client.getWorksOrder({ woNo: kept.woNo });
      expect(before.status).toBe("complete");
      expect(figures(before)).toEqual([1040, 1000, 40, "open"]);
      const split = yield* kept.client.completeWorksOrder({ woNo: kept.woNo, leftover: "stock" });
      expect(figures(split)).toEqual([1000, 1000, 0, "open"]);
      expect(split.leftovers.map((l) => [l.quantity, l.disposition])).toEqual([[40, "stock"]]);
      // Split off its pallet: the 40 are free, the 1,000 still the job's.
      const freed = yield* ledger.lockPallet(split.leftovers[0]!.palletId);
      expect([freed.quantity, freed.worksOrderNo, freed.unitCost]).toEqual([
        40,
        null,
        split.leftovers[0]!.unitCost,
      ]);
      const pallet = yield* ledger.lockPallet(receipt.palletIds[0]!);
      expect([pallet.quantity, pallet.worksOrderNo]).toEqual([1000, kept.woNo]);
    }),
  );

  it.effect("keeps a short job's stock and line for the call-offs still to ship", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, woNo, lineId, op, m1, m2, operatorCode } = yield* newJob({ order: true });
      yield* sql`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
        VALUES (${lineId}, 1, '2033-04-01', 500), (${lineId}, 2, '2033-07-01', 500)
      `;
      // 990 of 1,000 booked: the job doesn't complete itself, so staff complete it.
      yield* client.bookProduction({ operationId: op(m1).id, goodQty: 990, operatorCode });
      yield* client.bookProduction({ operationId: op(m2).id, goodQty: 990, operatorCode });
      yield* client.bookToStock({ woNo, quantity: 990 });
      const job = yield* client.completeWorksOrder({ woNo, leftover: "waste" });
      expect(job).toMatchObject({
        status: "complete",
        onHandQty: 990,
        leftoverQty: 0,
        orderLineStatus: "open",
        orderLineOutstandingQty: 1000,
        leftovers: [],
      });
    }),
  );
});
