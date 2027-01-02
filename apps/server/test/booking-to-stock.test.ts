import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { boardPallet, newStockJob } from "./records.ts";
import { fixtures, refusedAs, rpc, sql, suite } from "./support.ts";

/**
 * The old system's Booking screen: the last step booked complete, its goods into stock on the
 * pallet breakdown, in a warehouse and location, with one Update (`bookProductionToStock`); and
 * "Material issue complete".
 */

/** A stock job for 1000 on one machine, its spec on a stock sheet with 600 sheets issued. */
const newJob = Effect.gen(function* () {
  const board = yield* boardPallet(600);
  const version = { stockBoardPartId: board.partId };
  const { woNo, op, m1, operatorCode } = yield* newStockJob({}, { machines: 1, version });
  yield* rpc.issueMaterial({ woNo, palletId: board.palletId, quantity: 600 });
  return { woNo, operationId: op(m1), operatorCode };
});

suite("booking a last step into stock", (it) => {
  it("books the step and its goods to stock in one go, on the pallet breakdown", function* () {
    const { woNo, operationId, operatorCode } = yield* newJob;
    const warehouseCode = yield* fixtures.referenceCode("warehouse", "ZZWH2");
    const locationCode = yield* fixtures.referenceCode("location", "ZZBAY1");
    const done = yield* rpc.bookProductionToStock({
      booking: { operationId, goodQty: 1000, operatorCode, completeOperation: true },
      stock: {
        woNo,
        quantity: 1000,
        // 3 × 300 and 1 × 100, as the breakdown's lines expand.
        pallets: [{ quantity: 300 }, { quantity: 300 }, { quantity: 300 }, { quantity: 100 }],
        warehouseCode,
        locationCode,
      },
    });
    expect(done.booking.goodQty).toBe(1000);
    expect(done.receipt.quantity).toBe(1000);
    expect(done.receipt.palletIds).toHaveLength(4);

    const job = yield* rpc.getWorksOrder({ woNo });
    expect(job).toMatchObject({ status: "complete", bookedToStockQty: 1000 });
    const pallets = yield* sql`
      SELECT quantity::float8 AS quantity, warehouse_code AS "warehouseCode",
      location_code AS "locationCode"
      FROM pallets WHERE source_job_receipt_id = ${done.receipt.id} ORDER BY id
    `;
    expect(pallets).toEqual([
      { quantity: 300, warehouseCode, locationCode },
      { quantity: 300, warehouseCode, locationCode },
      { quantity: 300, warehouseCode, locationCode },
      { quantity: 100, warehouseCode, locationCode },
    ]);
  });

  it("books neither when the stock half is refused", function* () {
    const { woNo, operationId, operatorCode } = yield* newJob;
    yield* rpc
      .bookProductionToStock({
        booking: { operationId, goodQty: 1000, operatorCode, completeOperation: true },
        // The pallets add up to 900, not 1000.
        stock: { woNo, quantity: 1000, pallets: [{ quantity: 900 }] },
      })
      .pipe(refusedAs("ValidationFailed"));
    const job = yield* rpc.getWorksOrder({ woNo });
    expect(job.status).not.toBe("complete");
    expect(job).toMatchObject({ bookings: [], receipts: [] });

    const elsewhere = yield* newJob;
    yield* rpc
      .bookProductionToStock({
        booking: { operationId, goodQty: 1000, operatorCode },
        stock: { woNo: elsewhere.woNo, quantity: 1000 },
      })
      .pipe(refusedAs("ValidationFailed"));
    expect((yield* rpc.getWorksOrder({ woNo })).bookings).toEqual([]);
  });

  it("books once when retried with the same keys", function* () {
    const { woNo, operationId, operatorCode } = yield* newJob;
    const input = {
      booking: { operationId, goodQty: 1000, operatorCode, idempotencyKey: crypto.randomUUID() },
      stock: { woNo, quantity: 1000, idempotencyKey: crypto.randomUUID() },
    };
    const first = yield* rpc.bookProductionToStock(input);
    const again = yield* rpc.bookProductionToStock(input);
    expect(again.booking.id).toBe(first.booking.id);
    expect(again.receipt.id).toBe(first.receipt.id);
    expect(yield* rpc.getWorksOrder({ woNo })).toMatchObject({ bookedToStockQty: 1000 });
  });

  it("'Material issue complete' leaves no board to issue", function* () {
    const { woNo, operationId, operatorCode } = yield* newJob;
    expect((yield* rpc.getWorksOrder({ woNo })).boardIssueCompletedAt).toBeNull();
    yield* rpc.bookProduction({
      operationId,
      goodQty: 400,
      operatorCode,
      completeOperation: false,
      materialIssueComplete: true,
    });
    const job = yield* rpc.getWorksOrder({ woNo });
    expect(job.boardIssueCompletedAt).not.toBeNull();
    expect(job.status).not.toBe("complete");
  });
});
