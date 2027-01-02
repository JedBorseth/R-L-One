import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { StockLedger } from "../src/shared/index.ts";
import { boardIntoStock, newOrderJob, newStockJob } from "./records.ts";
import { day, fixtures, refusedAs, rpc, suite, update } from "./support.ts";

/**
 * Putting production mistakes right (docs/quote-to-invoice-gaps.md 4.2, 4.4, 4.7, 3.9):
 * completing a job asks why when its board was never issued or nothing was booked, a
 * complete job can be reopened, a correction rechecks whether the job is still complete, and
 * completing frees the board still held for the job.
 */

/** A stock job whose spec names a stock sheet as its board. */
const jobOnBoard = Effect.gen(function* () {
  const { partId: boardPartId } = yield* fixtures.boardPart();
  const job = yield* newStockJob({}, { version: { stockBoardPartId: boardPartId } });
  return { ...job, boardPartId };
});

const ticks = (job: { operations: ReadonlyArray<{ completedAt: Date | null }> }) =>
  job.operations.map((o) => o.completedAt !== null);

suite("job lifecycle", (it) => {
  it("asks why before completing a job whose board was never issued", function* () {
    const { woNo, boardPartId, job } = yield* jobOnBoard;
    yield* rpc
      .completeWorksOrder({ woNo })
      .pipe(
        refusedAs("ValidationFailed", "its board has not been issued and nothing has been booked"),
      );
    yield* rpc.completeWorksOrder({ woNo, reason: "  " }).pipe(refusedAs("ValidationFailed"));
    // Nor does ticking the last step complete it.
    yield* rpc
      .completeOperation({ operationId: job.operations.at(-1)!.id })
      .pipe(refusedAs("InvalidState", "board has not been issued"));

    const forced = yield* rpc.completeWorksOrder({ woNo, reason: "Customer cancelled" });
    expect([forced.status, forced.completionReason]).toEqual(["complete", "Customer cancelled"]);

    // Reopened, it takes its board and finished stock again.
    const reopened = yield* rpc.reopenWorksOrder({ woNo });
    expect(reopened).toMatchObject({ status: "open", completionReason: "", completedAt: null });
    expect(ticks(reopened)).toEqual([false, false]);
    const palletId = yield* boardIntoStock(boardPartId, 600);
    yield* rpc.issueMaterial({ woNo, palletId, quantity: 100 });
    yield* rpc.bookToStock({ woNo, quantity: 100 });
    // With board issued and stock booked no reason is asked for.
    const done = yield* rpc.completeWorksOrder({ woNo });
    expect([done.status, done.completionReason]).toEqual(["complete", ""]);
  });

  it("says on the list that an open job's order has shipped in full", function* () {
    const { woNo, lineId, partId } = yield* newOrderJob();
    const listed = () =>
      rpc
        .listWorksOrders({ search: String(woNo) })
        .pipe(Effect.map((rows) => rows.find((w) => w.woNo === woNo)));
    expect(yield* listed()).toMatchObject({ status: "open", shippedInFull: false });
    // Shipped from boxes already in stock: the job was never touched.
    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 1000 });
    expect(yield* listed()).toMatchObject({ status: "open", shippedInFull: true });
    // Nothing was made, and no reason is asked for: that its order has shipped is the reason.
    const done = yield* rpc.completeWorksOrder({ woNo });
    expect(done).toMatchObject({ completionReason: "Its order shipped in full" });
    expect(yield* listed()).toMatchObject({ status: "complete", shippedInFull: false });

    const stockJob = yield* rpc.createStockWorksOrder({
      partId,
      quantity: 10,
      dueOn: day("2033-03-03"),
    });
    expect(stockJob.shippedInFull).toBe(false);
  });

  it("asks why before completing a job with nothing booked", function* () {
    const { woNo, op, m1, operatorCode } = yield* newStockJob();
    yield* rpc
      .completeWorksOrder({ woNo })
      .pipe(
        refusedAs(
          "ValidationFailed",
          `job ${woNo} cannot be completed yet: nothing has been booked`,
        ),
      );
    // Time booked counts.
    yield* rpc.bookProduction({ operationId: op(m1), goodQty: 0, setupHours: 1, operatorCode });
    const done = yield* rpc.completeWorksOrder({ woNo, reason: "ignored" });
    expect([done.status, done.completionReason]).toEqual(["complete", ""]);
  });

  it("reopens a complete job, unticking what its completion ticked", function* () {
    const { woNo, op, m1, m2, operatorCode, reload } = yield* newStockJob();
    yield* rpc
      .reopenWorksOrder({ woNo })
      .pipe(refusedAs("InvalidState", { message: "job is not complete" }));

    // The first step finished on its own; completing the job ticked the second.
    yield* rpc.bookProduction({
      operationId: op(m1),
      goodQty: 1000,
      operatorCode,
      completeOperation: true,
    });
    yield* rpc.completeWorksOrder({ woNo });
    const reopened = yield* rpc.reopenWorksOrder({ woNo });
    expect(reopened.status).toBe("in_progress");
    expect(ticks(reopened)).toEqual([true, false]);
    yield* rpc.bookProduction({ operationId: op(m2), goodQty: 10, operatorCode });

    // Ticking the last step completes it again; reopening unticks that step.
    yield* rpc.completeOperation({ operationId: op(m2) });
    expect((yield* reload).status).toBe("complete");
    const again = yield* rpc.reopenWorksOrder({ woNo });
    expect(ticks(again)).toEqual([true, false]);

    // A cancelled job stays cancelled.
    const { woNo: cancelled } = yield* newStockJob();
    yield* rpc.cancelWorksOrder({ woNo: cancelled });
    yield* rpc
      .reopenWorksOrder({ woNo: cancelled })
      .pipe(refusedAs("InvalidState", { message: "job is cancelled" }));
  });

  it("takes overs on a job its last booking completed once it is reopened", function* () {
    const { woNo, op, m2, operatorCode, reload } = yield* newStockJob();
    const overs = { operationId: op(m2), goodQty: 30, operatorCode };
    yield* rpc.bookProduction({ ...overs, goodQty: 1000 });
    expect((yield* reload).status).toBe("complete");
    yield* rpc.bookProduction(overs).pipe(refusedAs("InvalidState"));

    yield* rpc.reopenWorksOrder({ woNo });
    yield* rpc.bookProduction({ ...overs, completeOperation: true });
    const job = yield* reload;
    expect(job.status).toBe("complete");
    expect(job.operations.at(-1)!.bookedQty).toBe(1030);
  });

  it("a correction or a return sent twice with one key counts once", function* () {
    const { woNo, op, m1, operatorCode, reload } = yield* newStockJob();
    const booking = yield* rpc.bookProduction({
      operationId: op(m1),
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
    const first = yield* rpc.correctBooking(input);
    expect((yield* rpc.correctBooking(input)).id).toBe(first.id);
    const made = Effect.map(reload, (job) => job.operations[0]!.bookedQty);
    expect(yield* made).toBe(400);
    // Opened before that correction: refused, with where the booking stands now.
    yield* rpc
      .correctBooking({ ...input, idempotencyKey: `zz-correct-other-${woNo}` })
      .pipe(refusedAs("InvalidState", "400 good"));
    expect(yield* made).toBe(400);
  });

  it("reopens a job its last booking completed when a correction takes it short", function* () {
    const { op, m2, operatorCode, reload } = yield* newStockJob();
    const book = (goodQty: number) =>
      rpc.bookProduction({ operationId: op(m2), goodQty, operatorCode });
    const booking = yield* book(1000);
    // Still at the planned quantity: still complete.
    yield* rpc.correctBooking({ bookingId: booking.id, scrapQty: 5 });
    expect((yield* reload).status).toBe("complete");

    yield* rpc.correctBooking({ bookingId: booking.id, goodQty: -100, notes: "Miscounted" });
    const job = yield* reload;
    expect(job.status).toBe("in_progress");
    expect(ticks(job)).toEqual([false, false]);
    // The rest gets booked, and the job completes itself again.
    yield* book(100);
    expect((yield* reload).status).toBe("complete");

    // A job completed by hand stays complete.
    const byHand = yield* newStockJob();
    const short = yield* rpc.bookProduction({
      operationId: byHand.op(byHand.m2),
      goodQty: 900,
      operatorCode: byHand.operatorCode,
      completeOperation: true,
    });
    yield* rpc.correctBooking({ bookingId: short.id, goodQty: -100 });
    expect((yield* byHand.reload).status).toBe("complete");

    // So does one closed out by hand after its booking completed it.
    const closed = yield* newStockJob();
    const full = yield* rpc.bookProduction({
      operationId: closed.op(closed.m2),
      goodQty: 1000,
      operatorCode: closed.operatorCode,
    });
    yield* rpc.completeWorksOrder({ woNo: closed.woNo });
    yield* rpc.correctBooking({ bookingId: full.id, goodQty: -100 });
    expect((yield* closed.reload).status).toBe("complete");
  });

  it("frees board still held for the job when it is completed", function* () {
    const ledger = yield* StockLedger;
    const { woNo, boardPartId, op, m1, operatorCode, reload } = yield* jobOnBoard;
    // Held for the job, as goods in does for board bought for it.
    const held = yield* boardIntoStock(boardPartId, 600, { worksOrderNo: woNo });
    const spare = yield* boardIntoStock(boardPartId, 200, { worksOrderNo: woNo });
    expect((yield* reload).heldBoardQty).toBe(800);

    const [issue] = yield* rpc.issueMaterial({ woNo, palletId: held, quantity: 500 });
    yield* rpc.bookProduction({ operationId: op(m1), goodQty: 450, operatorCode });
    // 50 sheets go back to their pallet.
    yield* rpc.reverseMaterialIssue({ issueId: issue!.id, quantity: 50 });
    expect(yield* reload).toMatchObject({ heldBoardQty: 350, boardIssuedQty: 450 });

    expect((yield* rpc.completeWorksOrder({ woNo })).heldBoardQty).toBe(0);
    for (const palletId of [held, spare]) {
      expect(yield* ledger.lockPallet(palletId)).toMatchObject({ worksOrderNo: null });
    }
    expect((yield* ledger.lockPallet(held)).quantity).toBe(150);
    // Board returned from a complete job goes back to its pallet, which is free.
    yield* rpc.reverseMaterialIssue({ issueId: issue!.id });
    expect((yield* ledger.lockPallet(held)).quantity).toBe(600);
  });
});
