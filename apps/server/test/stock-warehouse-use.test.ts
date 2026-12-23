import { expect, layer } from "@effect/vitest";
import { StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { StockHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** A finished part of a new spec; returns its id. */
const finishedPart = Effect.gen(function* () {
  const customer = yield* fixtures.customer(zz("C"));
  const { specVersionId } = yield* fixtures.spec(customer);
  return yield* fixtures.finishedPart(specVersionId, customer);
});

/** An open works order for a part; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 100, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.orDie);
    return rows[0]!.woNo;
  });

layer(testLayer(StockHandlers))("warehouse use", (it) => {
  it.effect("takes stock used in our warehouse out as warehouse use, oldest free first", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(StockRpcs);
      const partId = yield* finishedPart;

      // Marked as used in our warehouse, it lists with the others.
      const marked = yield* client.updatePart({ id: partId, warehouseUse: true });
      expect(marked.warehouseUse).toBe(true);
      const listed = yield* client.listParts({ warehouseUseOnly: true, limit: 500 });
      expect(listed.map((p) => p.id)).toContain(partId);

      // Two free pallets (the first older) and one held for a job.
      const first = yield* client.adjustStock({ partId, quantityDelta: 30, reasonText: "found" });
      const second = yield* client.adjustStock({ partId, quantityDelta: 50, reasonText: "found" });
      yield* sql`
        UPDATE pallets SET created_at = now() - interval '2 days' WHERE id = ${first.id}
      `.pipe(Effect.orDie);
      const woNo = yield* worksOrder(partId);
      yield* client.adjustStock({
        partId,
        quantityDelta: 20,
        reasonText: "made",
        worksOrderNo: woNo,
      });

      // 40 empties the older pallet and takes 10 from the next; the job's stock is untouched.
      const after = yield* client.recordWarehouseUse({ partId, quantity: 40, note: "Packing" });
      expect(after.physical).toBe(60);
      expect(after.allocated).toBe(20);
      const left = Object.fromEntries(after.pallets.map((p) => [p.id, p.quantity]));
      expect(left[first.id]).toBeUndefined();
      expect(left[second.id]).toBe(40);

      const movements = yield* client.listStockMovements({ partId, type: "warehouse_use" });
      expect(movements.map((m) => m.quantityDelta).sort((a, b) => a - b)).toEqual([-30, -10]);
      for (const m of movements) {
        expect(m).toMatchObject({ reference: "Warehouse use", reasonText: "Packing" });
        expect(m.createdByName).not.toBeNull();
      }
      // Kept apart from count corrections.
      const adjustments = yield* client.listStockMovements({ partId, type: "adjustment" });
      expect(adjustments.every((m) => m.quantityDelta > 0)).toBe(true);

      // Never more than the free stock, and never from a job's pallet.
      const tooMuch = yield* client.recordWarehouseUse({ partId, quantity: 41 }).pipe(Effect.flip);
      expect(tooMuch._tag).toBe("InsufficientStock");
      const jobPallet = after.pallets.find((p) => p.worksOrderNo === woNo)!;
      const fromJob = yield* client
        .recordWarehouseUse({ partId, quantity: 1, palletId: jobPallet.id })
        .pipe(Effect.flip);
      expect(fromJob._tag).toBe("InvalidState");

      // A chosen pallet.
      const chosen = yield* client.recordWarehouseUse({
        partId,
        quantity: 5,
        palletId: second.id,
      });
      expect(chosen.physical).toBe(55);
    }),
  );

  it.effect("needs stock.adjust, like an adjustment", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const partId = yield* finishedPart;
      yield* client.adjustStock({ partId, quantityDelta: 10, reasonText: "found" });
      const refused = yield* client
        .recordWarehouseUse({ partId, quantity: 1 })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
    }),
  );
});
