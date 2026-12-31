import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

/**
 * Putting production mistakes right (docs/quote-to-invoice-gaps.md 4.2, 4.4, 4.7, 3.9):
 * completing a job asks why when its board was never issued or nothing was booked, a
 * complete job can be reopened, a correction rechecks whether the job is still complete, and
 * completing frees the board still held for the job.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A job for 1000 over two machines (m1, then m2); `board` names a stock sheet on its spec. */
const newJob = (options: { board?: boolean; order?: boolean } = {}) =>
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
    if (options.order) {
      const orderNo = yield* (yield* Sequences).next("sales_order");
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
    const job = yield* client.getWorksOrder({ woNo });
    const op = (code: string) => job.operations.find((o) => o.machineCode === code)!;
    const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
    return { client, job, woNo, op, m1, m2, partId, board, operatorCode, lineId };
  }).pipe(Effect.orDie);

/** A pallet of board; `woNo` holds it for that job, as goods in does for board bought for it. */
const boardPallet = (partId: number, quantity = 600, woNo: number | null = null) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "adjustment",
      partId,
      quantity,
      unitCost: 3.22,
      reference: "test board",
      worksOrderNo: woNo,
    });
  });

const ticks = (job: { operations: ReadonlyArray<{ completedAt: Date | null }> }) =>
  job.operations.map((o) => o.completedAt !== null);

layer(testLayer(ProductionHandlers))("job lifecycle", (it) => {
  it.effect("asks why before completing a job whose board was never issued", () =>
    Effect.gen(function* () {
      const { client, woNo, board } = yield* newJob({ board: true });
      const refused = yield* client.completeWorksOrder({ woNo }).pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      expect(refused).toHaveProperty(
        "message",
        expect.stringContaining("its board has not been issued and nothing has been booked"),
      );
      const blank = yield* client.completeWorksOrder({ woNo, reason: "  " }).pipe(Effect.flip);
      expect(blank._tag).toBe("ValidationFailed");
      // Nor does ticking the last step complete it.
      const job = yield* client.getWorksOrder({ woNo });
      const ticked = yield* client
        .completeOperation({ operationId: job.operations.at(-1)!.id })
        .pipe(Effect.flip);
      expect(ticked).toHaveProperty(
        "message",
        expect.stringContaining("board has not been issued"),
      );

      const forced = yield* client.completeWorksOrder({ woNo, reason: "Customer cancelled" });
      expect([forced.status, forced.completionReason]).toEqual(["complete", "Customer cancelled"]);

      // Reopened, it takes its board and finished stock again.
      const reopened = yield* client.reopenWorksOrder({ woNo });
      expect([reopened.status, reopened.completionReason, reopened.completedAt]).toEqual([
        "open",
        "",
        null,
      ]);
      expect(ticks(reopened)).toEqual([false, false]);
      yield* client.issueMaterial({
        woNo,
        palletId: yield* boardPallet(board.partId),
        quantity: 100,
      });
      yield* client.bookToStock({ woNo, quantity: 100 });
      // With board issued and stock booked no reason is asked for.
      const done = yield* client.completeWorksOrder({ woNo });
      expect([done.status, done.completionReason]).toEqual(["complete", ""]);
    }),
  );

  it.effect("says on the list that an open job's order has shipped in full", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, woNo, lineId, partId } = yield* newJob({ order: true });
      const listed = () =>
        client
          .listWorksOrders({ search: String(woNo) })
          .pipe(Effect.map((rows) => rows.find((w) => w.woNo === woNo)));
      expect(yield* listed()).toMatchObject({ status: "open", shippedInFull: false });
      // Shipped from boxes already in stock: the job was never touched.
      yield* sql`UPDATE sales_order_lines SET despatched_qty = 1000 WHERE id = ${lineId}`;
      expect(yield* listed()).toMatchObject({ status: "open", shippedInFull: true });
      // Nothing was made, and no reason is asked for: that its order has shipped is the reason.
      const done = yield* client.completeWorksOrder({ woNo });
      expect(done).toMatchObject({ completionReason: "Its order shipped in full" });
      expect(yield* listed()).toMatchObject({ status: "complete", shippedInFull: false });

      const stockJob = yield* client.createStockWorksOrder({
        partId,
        quantity: 10,
        dueOn: "2033-03-03" as IsoDate,
      });
      expect(stockJob.shippedInFull).toBe(false);
    }),
  );

  it.effect("asks why before completing a job with nothing booked", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, operatorCode } = yield* newJob();
      const refused = yield* client.completeWorksOrder({ woNo }).pipe(Effect.flip);
      expect(refused).toHaveProperty(
        "message",
        expect.stringContaining(`job ${woNo} cannot be completed yet: nothing has been booked`),
      );
      // Time booked counts.
      yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 0,
        setupHours: 1,
        operatorCode,
      });
      const done = yield* client.completeWorksOrder({ woNo, reason: "ignored" });
      expect([done.status, done.completionReason]).toEqual(["complete", ""]);
    }),
  );

  it.effect("reopens a complete job, unticking what its completion ticked", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, m2, operatorCode } = yield* newJob();
      const open = yield* client.reopenWorksOrder({ woNo }).pipe(Effect.flip);
      expect(open).toMatchObject({ _tag: "InvalidState", message: "job is not complete" });

      // The first step finished on its own; completing the job ticked the second.
      yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 1000,
        operatorCode,
        completeOperation: true,
      });
      yield* client.completeWorksOrder({ woNo });
      const reopened = yield* client.reopenWorksOrder({ woNo });
      expect(reopened.status).toBe("in_progress");
      expect(ticks(reopened)).toEqual([true, false]);
      yield* client.bookProduction({ operationId: op(m2).id, goodQty: 10, operatorCode });

      // Ticking the last step completes it again; reopening unticks that step.
      yield* client.completeOperation({ operationId: op(m2).id });
      expect((yield* client.getWorksOrder({ woNo })).status).toBe("complete");
      const again = yield* client.reopenWorksOrder({ woNo });
      expect(ticks(again)).toEqual([true, false]);

      // A cancelled job stays cancelled.
      const other = yield* newJob();
      yield* other.client.cancelWorksOrder({ woNo: other.woNo });
      const cancelled = yield* other.client
        .reopenWorksOrder({ woNo: other.woNo })
        .pipe(Effect.flip);
      expect(cancelled).toMatchObject({
        _tag: "InvalidState",
        message: "job is cancelled",
      });
    }),
  );

  it.effect("takes overs on a job its last booking completed once it is reopened", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m2, operatorCode } = yield* newJob();
      yield* client.bookProduction({ operationId: op(m2).id, goodQty: 1000, operatorCode });
      expect((yield* client.getWorksOrder({ woNo })).status).toBe("complete");
      const late = yield* client
        .bookProduction({ operationId: op(m2).id, goodQty: 30, operatorCode })
        .pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");

      yield* client.reopenWorksOrder({ woNo });
      yield* client.bookProduction({
        operationId: op(m2).id,
        goodQty: 30,
        operatorCode,
        completeOperation: true,
      });
      const job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("complete");
      expect(job.operations.at(-1)!.bookedQty).toBe(1030);
    }),
  );

  it.effect("a correction or a return sent twice with one key counts once", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m1, operatorCode } = yield* newJob();
      const booking = yield* client.bookProduction({
        operationId: op(m1).id,
        goodQty: 500,
        operatorCode,
      });
      const figures = { scrapQty: 0, setupHours: 0, runHours: 0, downHours: 0 };
      const input = {
        bookingId: booking.id,
        goodQty: -100,
        was: { ...figures, goodQty: 500 },
        idempotencyKey: `zz-correct-${woNo}`,
      };
      const first = yield* client.correctBooking(input);
      expect((yield* client.correctBooking(input)).id).toBe(first.id);
      const made = () =>
        client
          .getWorksOrder({ woNo })
          .pipe(Effect.map((job) => job.operations.find((o) => o.machineCode === m1)!.bookedQty));
      expect(yield* made()).toBe(400);
      // Opened before that correction: refused, with where the booking stands now.
      const stale = yield* client
        .correctBooking({ ...input, idempotencyKey: `zz-correct-other-${woNo}` })
        .pipe(Effect.flip);
      expect(stale._tag).toBe("InvalidState");
      expect(stale.message).toContain("400 good");
      expect(yield* made()).toBe(400);
    }),
  );

  it.effect("reopens a job its last booking completed when a correction takes it short", () =>
    Effect.gen(function* () {
      const { client, woNo, op, m2, operatorCode } = yield* newJob();
      const booking = yield* client.bookProduction({
        operationId: op(m2).id,
        goodQty: 1000,
        operatorCode,
      });
      // Still at the planned quantity: still complete.
      yield* client.correctBooking({ bookingId: booking.id, scrapQty: 5 });
      expect((yield* client.getWorksOrder({ woNo })).status).toBe("complete");

      yield* client.correctBooking({ bookingId: booking.id, goodQty: -100, notes: "Miscounted" });
      let job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("in_progress");
      expect(ticks(job)).toEqual([false, false]);
      // The rest gets booked, and the job completes itself again.
      yield* client.bookProduction({ operationId: op(m2).id, goodQty: 100, operatorCode });
      job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("complete");

      // A job completed by hand stays complete.
      const byHand = yield* newJob();
      const short = yield* byHand.client.bookProduction({
        operationId: byHand.op(byHand.m2).id,
        goodQty: 900,
        operatorCode: byHand.operatorCode,
        completeOperation: true,
      });
      yield* byHand.client.correctBooking({ bookingId: short.id, goodQty: -100 });
      expect((yield* byHand.client.getWorksOrder({ woNo: byHand.woNo })).status).toBe("complete");

      // So does one closed out by hand after its booking completed it.
      const closed = yield* newJob();
      const full = yield* closed.client.bookProduction({
        operationId: closed.op(closed.m2).id,
        goodQty: 1000,
        operatorCode: closed.operatorCode,
      });
      yield* closed.client.completeWorksOrder({ woNo: closed.woNo });
      yield* closed.client.correctBooking({ bookingId: full.id, goodQty: -100 });
      expect((yield* closed.client.getWorksOrder({ woNo: closed.woNo })).status).toBe("complete");
    }),
  );

  it.effect("frees board still held for the job when it is completed", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { client, woNo, board, op, m1, operatorCode } = yield* newJob({ board: true });
      const held = yield* boardPallet(board.partId, 600, woNo);
      const spare = yield* boardPallet(board.partId, 200, woNo);
      let job = yield* client.getWorksOrder({ woNo });
      expect(job.heldBoardQty).toBe(800);

      const [issue] = yield* client.issueMaterial({ woNo, palletId: held, quantity: 500 });
      yield* client.bookProduction({ operationId: op(m1).id, goodQty: 450, operatorCode });
      // 50 sheets go back to their pallet.
      yield* client.reverseMaterialIssue({ issueId: issue!.id, quantity: 50 });
      job = yield* client.getWorksOrder({ woNo });
      expect([job.heldBoardQty, job.boardIssuedQty]).toEqual([350, 450]);

      job = yield* client.completeWorksOrder({ woNo });
      expect(job.heldBoardQty).toBe(0);
      for (const palletId of [held, spare]) {
        const pallet = yield* ledger.lockPallet(palletId);
        expect(pallet.worksOrderNo).toBeNull();
      }
      expect((yield* ledger.lockPallet(held)).quantity).toBe(150);
      // Board returned from a complete job goes back to its pallet, which is free.
      yield* client.reverseMaterialIssue({ issueId: issue!.id });
      expect((yield* ledger.lockPallet(held)).quantity).toBe(600);
    }),
  );
});
