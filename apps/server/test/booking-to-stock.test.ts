import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

/**
 * The old system's Booking screen: the last step booked complete, its goods into stock on the
 * pallet breakdown, in a warehouse and location, with one Update (`bookProductionToStock`); and
 * "Material issue complete".
 */

const Rows = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownEffect(Schema.Array(schema));
const decodePallets = Rows(
  Schema.Struct({
    quantity: Schema.Number,
    warehouseCode: Schema.NullOr(Schema.String),
    locationCode: Schema.String,
  }),
);

/** A stock job for 1000 on one machine, its spec on a stock sheet with 600 sheets issued. */
const newJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(ProductionRpcs);
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const board = yield* fixtures.boardPart();
  yield* sql`
    UPDATE spec_versions SET stock_board_part_id = ${board.partId}
    WHERE id = ${spec.specVersionId}
  `;
  const { woNo } = yield* client.createStockWorksOrder({
    partId,
    quantity: 1000,
    dueOn: "2033-03-03" as IsoDate,
  });
  const palletId = yield* (yield* StockLedger).receive({
    type: "adjustment",
    partId: board.partId,
    quantity: 600,
    unitCost: 3.22,
    reference: "test board",
  });
  yield* client.issueMaterial({ woNo, palletId, quantity: 600 });
  const job = yield* client.getWorksOrder({ woNo });
  const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
  return { client, sql, woNo, operationId: job.operations[0]!.id, operatorCode };
}).pipe(Effect.orDie);

layer(testLayer(ProductionHandlers))("booking a last step into stock", (it) => {
  it.effect("books the step and its goods to stock in one go, on the pallet breakdown", () =>
    Effect.gen(function* () {
      const { client, sql, woNo, operationId, operatorCode } = yield* newJob;
      const warehouse = yield* fixtures.referenceCode("warehouse", "ZZWH2");
      const location = yield* fixtures.referenceCode("location", "ZZBAY1");
      const done = yield* client.bookProductionToStock({
        booking: { operationId, goodQty: 1000, operatorCode, completeOperation: true },
        stock: {
          woNo,
          quantity: 1000,
          // 3 × 300 and 1 × 100, as the breakdown's lines expand.
          pallets: [{ quantity: 300 }, { quantity: 300 }, { quantity: 300 }, { quantity: 100 }],
          warehouseCode: warehouse,
          locationCode: location,
        },
      });
      expect(done.booking.goodQty).toBe(1000);
      expect(done.receipt.quantity).toBe(1000);
      expect(done.receipt.palletIds).toHaveLength(4);

      const job = yield* client.getWorksOrder({ woNo });
      expect(job.status).toBe("complete");
      expect(job.bookedToStockQty).toBe(1000);
      const pallets = yield* sql`
        SELECT quantity::float8 AS quantity, warehouse_code AS "warehouseCode",
               location_code AS "locationCode"
        FROM pallets WHERE source_job_receipt_id = ${done.receipt.id} ORDER BY id
      `.pipe(Effect.flatMap(decodePallets));
      expect(pallets).toEqual([
        { quantity: 300, warehouseCode: warehouse, locationCode: location },
        { quantity: 300, warehouseCode: warehouse, locationCode: location },
        { quantity: 300, warehouseCode: warehouse, locationCode: location },
        { quantity: 100, warehouseCode: warehouse, locationCode: location },
      ]);
    }),
  );

  it.effect("books neither when the stock half is refused", () =>
    Effect.gen(function* () {
      const { client, woNo, operationId, operatorCode } = yield* newJob;
      const refused = yield* client
        .bookProductionToStock({
          booking: { operationId, goodQty: 1000, operatorCode, completeOperation: true },
          // The pallets add up to 900, not 1000.
          stock: { woNo, quantity: 1000, pallets: [{ quantity: 900 }] },
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      const job = yield* client.getWorksOrder({ woNo });
      expect(job.status).not.toBe("complete");
      expect(job.bookings).toEqual([]);
      expect(job.receipts).toEqual([]);

      const elsewhere = yield* newJob;
      const wrongJob = yield* client
        .bookProductionToStock({
          booking: { operationId, goodQty: 1000, operatorCode },
          stock: { woNo: elsewhere.woNo, quantity: 1000 },
        })
        .pipe(Effect.flip);
      expect(wrongJob._tag).toBe("ValidationFailed");
      expect((yield* client.getWorksOrder({ woNo })).bookings).toEqual([]);
    }),
  );

  it.effect("books once when retried with the same keys", () =>
    Effect.gen(function* () {
      const { client, woNo, operationId, operatorCode } = yield* newJob;
      const input = {
        booking: { operationId, goodQty: 1000, operatorCode, idempotencyKey: crypto.randomUUID() },
        stock: { woNo, quantity: 1000, idempotencyKey: crypto.randomUUID() },
      };
      const first = yield* client.bookProductionToStock(input);
      const again = yield* client.bookProductionToStock(input);
      expect(again.booking.id).toBe(first.booking.id);
      expect(again.receipt.id).toBe(first.receipt.id);
      const job = yield* client.getWorksOrder({ woNo });
      expect(job.bookedToStockQty).toBe(1000);
    }),
  );

  it.effect("'Material issue complete' leaves no board to issue", () =>
    Effect.gen(function* () {
      const { client, woNo, operationId, operatorCode } = yield* newJob;
      expect((yield* client.getWorksOrder({ woNo })).boardIssueCompletedAt).toBeNull();
      yield* client.bookProduction({
        operationId,
        goodQty: 400,
        operatorCode,
        completeOperation: false,
        materialIssueComplete: true,
      });
      const job = yield* client.getWorksOrder({ woNo });
      expect(job.boardIssueCompletedAt).not.toBeNull();
      expect(job.status).not.toBe("complete");
    }),
  );
});
