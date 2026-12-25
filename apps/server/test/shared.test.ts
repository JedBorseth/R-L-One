import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer } from "./support.ts";

const decodeMovements = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      palletId: Schema.Int,
      type: Schema.String,
      delta: Schema.Number,
      stockAfter: Schema.Number,
      quantity: Schema.Number,
      closed: Schema.Boolean,
    }),
  ),
);

/** The parts' stock movements, oldest first, each with what its pallet holds now. */
const movements = (partIds: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`
      SELECT m.pallet_id AS "palletId", m.type, m.quantity_delta::float8 AS delta,
             m.stock_after::float8 AS "stockAfter", p.quantity::float8 AS quantity,
             p.closed_at IS NOT NULL AS closed
      FROM stock_movements m JOIN pallets p ON p.id = m.pallet_id
      WHERE m.part_id IN ${sql.in(partIds)} ORDER BY m.id
    `.pipe(Effect.flatMap(decodeMovements));
  }).pipe(Effect.orDie);

layer(testLayer(Layer.empty))("shared services", (it) => {
  it.effect("hands out increasing numbers", () =>
    Effect.gen(function* () {
      const sequences = yield* Sequences;
      const a = yield* sequences.next("grn");
      const b = yield* sequences.next("grn");
      expect(b).toBeGreaterThan(a);
    }),
  );

  it.effect("receives, takes and refuses to over-take stock", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { partId } = yield* fixtures.boardPart();
      const palletId = yield* ledger.receive({
        type: "adjustment",
        partId,
        quantity: 400,
        unitCost: 3.22,
        reference: "test",
      });
      const taken = yield* ledger.take({
        type: "material_issue",
        palletId,
        quantity: 150,
        reference: "test",
      });
      expect(taken.quantity).toBe(400);
      const error = yield* ledger
        .take({ type: "material_issue", palletId, quantity: 251, reference: "test" })
        .pipe(Effect.flip);
      expect(error._tag).toBe("InsufficientStock");
      const after = yield* ledger.lockPallet(palletId);
      expect(after.quantity).toBe(250);
    }),
  );

  it.effect("receives and changes many pallets, each movement counting those before it", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const a = (yield* fixtures.boardPart()).partId;
      const b = (yield* fixtures.boardPart()).partId;
      const stock = (partId: number, quantity: number) =>
        ({ type: "adjustment", partId, quantity, unitCost: 1, reference: "test" }) as const;
      // Whole and decimal quantities together, of two parts.
      const ids = yield* ledger.receiveMany([
        stock(a, 312),
        stock(b, 5),
        stock(a, 0.56),
        stock(a, 10.5),
      ]);
      expect(ids).toEqual([...ids].sort((x, y) => x - y));
      expect(yield* ledger.receiveMany([])).toEqual([]);

      // In the order asked, not in id order; null leaves a pallet alone.
      const order = [ids[3]!, ids[1]!, ids[0]!, ids[2]!];
      const before = yield* ledger.changeMany(order, (_, i) =>
        Effect.succeed(
          [
            { type: "despatch_issue", take: 10.5, reference: "out" } as const,
            { type: "adjustment", add: 2, reference: "in" } as const,
            { type: "despatch_issue", take: 0.25, reference: "out" } as const,
            null,
          ][i]!,
        ),
      );
      expect(before.map((p) => p.quantity)).toEqual([10.5, 5, 312, 0.56]);
      const all = yield* movements([a, b]);
      expect(all.map((m) => [m.palletId, m.type, m.delta, m.stockAfter])).toEqual([
        [ids[0], "adjustment", 312, 312],
        [ids[1], "adjustment", 5, 5],
        [ids[2], "adjustment", 0.56, 312.56],
        [ids[3], "adjustment", 10.5, 323.06],
        [ids[3], "despatch_issue", -10.5, 312.56],
        [ids[1], "adjustment", 2, 7],
        [ids[0], "despatch_issue", -0.25, 312.31],
      ]);
      expect(all.slice(0, 4).map((m) => [m.quantity, m.closed])).toEqual([
        [311.75, false],
        [7, false],
        [0.56, false],
        [0, true],
      ]);
    }),
  );

  it.effect("changes no pallet when one of many is refused, naming the first", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { partId } = yield* fixtures.boardPart();
      const ids = yield* ledger.receiveMany(
        [10, 20].map((quantity) => ({
          type: "adjustment" as const,
          partId,
          quantity,
          unitCost: 1,
          reference: "test",
        })),
      );
      const take = (quantity: number) => () =>
        Effect.succeed({ type: "despatch_issue", take: quantity, reference: "out" } as const);
      const short = yield* ledger
        .changeMany([ids[1]!, ids[0]!, 999999999], take(15))
        .pipe(Effect.flip);
      expect(short).toMatchObject({ _tag: "InsufficientStock", requested: 15, available: 10 });
      const missing = yield* ledger
        .changeMany([ids[1]!, 999999999, ids[0]!], take(15))
        .pipe(Effect.flip);
      expect(missing).toMatchObject({ _tag: "NotFound", key: "999999999" });
      expect((yield* movements([partId])).map((m) => m.quantity)).toEqual([10, 20]);
    }),
  );
});

describe("support", () => {
  it("is importable", () => expect(fixtures.customer).toBeTypeOf("function"));
});
