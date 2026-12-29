import { expect, layer } from "@effect/vitest";
import { QuoteRpcs, type StockSheet, type StockSheetQuery } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { StockSheetsLive, stockSheetsHandlers } from "../src/quoting/stock-sheets-handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** The stock sheets RPC on its own; the other quoting RPCs are placeholders here. */
const StockSheetHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    const placeholders = Object.fromEntries(
      [...QuoteRpcs.requests.keys()].map((tag) => [tag, todo(tag)]),
    ) as unknown as QuoteHandlerFns;
    return { ...placeholders, ...(yield* stockSheetsHandlers) };
  }),
).pipe(Layer.provide(StockSheetsLive));

const client = RpcTest.makeClient(QuoteRpcs);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A made-up material; returns its id. */
const material = (grade: string, fluteCode: string | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      INSERT INTO materials (grade, flute_code, description) VALUES (${grade}, ${fluteCode}, 'ZZ test board')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    return rows[0]!.id;
  });

/** A board part of a material, W × L inches; returns its id and part number. */
const sheet = (
  materialId: number,
  w: number,
  l: number,
  options: { stockBoard?: boolean; active?: boolean } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const partNo = zz("SS");
    const rows = yield* sql`
      INSERT INTO parts (part_no, kind, description, material_id, deckle_16ths, chop_16ths,
                         is_stock_board, active)
      VALUES (${partNo}, 'board', 'ZZ stock sheet', ${materialId}, ${w * 16}, ${l * 16},
              ${options.stockBoard ?? true}, ${options.active ?? true})
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    return { partId: rows[0]!.id, partNo };
  });

/** A pallet of a part at a location, optionally allocated to a job. */
const pallet = (partId: number, quantity: number, location: string, woNo: number | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO pallets (part_id, location_code, quantity, works_order_no)
      VALUES (${partId}, ${location}, ${quantity}, ${woNo})
    `.pipe(Effect.orDie);
  });

/** A stock job for a part, to allocate pallets to; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.orDie);
    return rows[0]!.woNo;
  });

layer(testLayer(StockSheetHandlers))("stock sheets RPC", (it) => {
  it.effect("lists full stock sheets with free stock for the quote's board", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO flutes (code) VALUES ('C'), ('B') ON CONFLICT DO NOTHING`.pipe(
        Effect.orDie,
      );
      // A made-up edge-crush number no real grade has, so only this test's sheets match.
      const n = 70_000 + Math.floor(Math.random() * 29_999);
      const loc1 = yield* fixtures.referenceCode("location", zz("L"));
      const loc2 = yield* fixtures.referenceCode("location", zz("L"));

      const kraft = yield* material(`ECT ${n} C`);
      const big = yield* sheet(kraft, 48, 96);
      yield* pallet(big.partId, 40, loc1);
      yield* pallet(big.partId, 60, loc2);
      const allocatedToo = yield* sheet(kraft, 40, 60);
      yield* pallet(allocatedToo.partId, 25, loc1);
      yield* pallet(allocatedToo.partId, 75, loc2, yield* worksOrder(allocatedToo.partId));
      // Left out: no stock, only allocated stock, inactive, not stock board (job board).
      yield* sheet(kraft, 42, 50);
      const allocated = yield* sheet(kraft, 36, 48);
      yield* pallet(allocated.partId, 100, loc1, yield* worksOrder(allocated.partId));
      const inactive = yield* sheet(kraft, 30, 40, { active: false });
      yield* pallet(inactive.partId, 100, loc1);
      const jobBoard = yield* sheet(kraft, 20, 52, { stockBoard: false });
      yield* pallet(jobBoard.partId, 100, loc1);
      // The flute from the material's flute code.
      const byCode = yield* material(`ECT${n}`, "C");
      const coded = yield* sheet(byCode, 60, 70);
      yield* pallet(coded.partId, 5, loc1);
      // Other board: white liner, B flute, an upgrade (WRA) in the grade.
      const white = yield* material(`ECT ${n} C White`);
      const whiteSheet = yield* sheet(white, 48, 80);
      yield* pallet(whiteSheet.partId, 10, loc1);
      for (const grade of [`ECT ${n} B`, `ECT ${n} C WRA`]) {
        const other = yield* sheet(yield* material(grade), 48, 96);
        yield* pallet(other.partId, 10, loc1);
      }

      const board: StockSheetQuery = { wall: "SW", flute: "C", grade: `ECT${n}`, liner: "kraft" };
      const sheets = yield* rpc.listStockSheets(board);
      expect(
        [...sheets]
          .map((s) => [s.partNo, s.sheetW, s.sheetL, s.onHand, s.physical, s.locations])
          .sort(),
      ).toEqual(
        [
          [big.partNo, 48, 96, 100, 100, [loc2, loc1]],
          [allocatedToo.partNo, 40, 60, 25, 100, [loc1]],
          [coded.partNo, 60, 70, 5, 5, [loc1]],
        ].sort(),
      );
      expect(sheets.find((s) => s.partNo === big.partNo)?.materialGrade).toBe(`ECT ${n} C`);

      const whites = yield* rpc.listStockSheets({ ...board, liner: "white" });
      expect(whites.map((s) => s.partNo)).toEqual([whiteSheet.partNo]);
      expect(yield* rpc.listStockSheets({ ...board, wall: "DW", flute: "BC" })).toEqual([]);
      // A board with no flute picked matches grade and liner: the B flute sheet too.
      const anyFlute = yield* rpc.listStockSheets({ ...board, flute: null });
      expect(anyFlute).toHaveLength(4);
    }),
  );

  it.effect("lists hex by thickness, with what a free sheet cost", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      // A made-up thickness no real hex has.
      const n = 70_000 + Math.floor(Math.random() * 29_999);
      const loc = yield* fixtures.referenceCode("location", zz("L"));
      const grade = yield* material(`HEX ${n}.0 Kraft`);
      const costed = yield* sheet(grade, 48, 96);
      yield* pallet(costed.partId, 30, loc);
      yield* pallet(costed.partId, 10, loc);
      yield* sql`
        UPDATE pallets SET unit_cost = CASE quantity WHEN 30 THEN 12 ELSE 16 END
        WHERE part_id = ${costed.partId}
      `.pipe(Effect.orDie);
      const byPart = yield* sheet(grade, 48, 48);
      yield* pallet(byPart.partId, 5, loc);
      yield* sql`UPDATE parts SET sheet_cost = 7.5 WHERE id = ${byPart.partId}`.pipe(Effect.orDie);
      const noCost = yield* sheet(grade, 40, 48);
      yield* pallet(noCost.partId, 5, loc);

      const query: StockSheetQuery = {
        wall: "SW",
        flute: "HC",
        grade: `HEX${n}`,
        liner: "kraft",
      };
      const costs = (sheets: ReadonlyArray<StockSheet>) =>
        Object.fromEntries(sheets.map((s) => [s.partNo, s.unitCost]));
      expect(costs(yield* rpc.listStockSheets(query))).toEqual({
        [costed.partNo]: 13,
        [byPart.partNo]: 7.5,
        [noCost.partNo]: null,
      });
      expect(yield* rpc.listStockSheets({ ...query, grade: `HEX${n + 1}` })).toEqual([]);
      // Staff who see neither costs nor a quote's workings see the sheets without their cost.
      const seen = yield* rpc.listStockSheets(query).pipe(asRoles(["readonly"]));
      expect(seen).toHaveLength(3);
      expect(seen.every((s) => s.unitCost === null)).toBe(true);
    }),
  );
});
