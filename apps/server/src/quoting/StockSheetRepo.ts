import { StockSheet, type StockSheetQuery } from "@rl-one/domain";
import { parseStockGrade, stockBoardMatches } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";

/**
 * Stock sheets on quotes (docs/quoting.md, "Stock sheets"; rl-erp round 21): the full stock
 * sheets with free stock whose board grade matches a quote's board.
 *
 * Full sheets are active board parts flagged as stock board (`is_stock_board`); board bought
 * for one job, and anything else not flagged, is left out. Grades are free text in RL One, so
 * the rows are read here and matched with the domain's `parseStockGrade` / `stockBoardMatches`
 * (a few dozen stock sizes; no need to match in SQL).
 *
 * A sheet's cost is what the free pallets cost on average, else the part's sheet cost, as the
 * board decision's stock sheets have it; the handler keeps it from staff who may not see it.
 */

const readSheets = rowsOf({
  ...Struct.omit(StockSheet.fields, ["sheetW", "sheetL"]),
  fluteCode: Schema.NullOr(Schema.String),
  deckle16ths: Schema.Int,
  chop16ths: Schema.Int,
});

export class StockSheetRepo extends Context.Service<StockSheetRepo>()(
  "rl-one/quoting/StockSheetRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = Effect.fn("StockSheetRepo.list")(function* (query: StockSheetQuery) {
        const rows = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.description,
                 m.grade AS "materialGrade", m.flute_code AS "fluteCode",
                 p.deckle_16ths AS "deckle16ths", p.chop_16ths AS "chop16ths",
                 s.free::float8 AS "onHand", s.physical::float8 AS physical, s.locations,
                 nullif(CASE WHEN s.cost > 0 THEN s.cost / s.free
                             ELSE coalesce(p.sheet_cost, 0) END, 0)::float8 AS "unitCost"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(pl.quantity), 0) AS physical,
                   coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL), 0) AS free,
                   coalesce(
                     sum(pl.quantity * pl.unit_cost) FILTER (WHERE pl.works_order_no IS NULL), 0
                   ) AS cost,
                   coalesce(
                     array_agg(pl.location_code ORDER BY pl.quantity DESC)
                       FILTER (WHERE pl.works_order_no IS NULL),
                     '{}'
                   ) AS locations
            FROM pallets pl
            WHERE pl.part_id = p.id AND pl.quantity > 0 AND pl.not_as_ordered IS NULL
          ) s
          WHERE p.kind = 'board' AND p.is_stock_board AND p.active
            AND p.deckle_16ths IS NOT NULL AND p.chop_16ths IS NOT NULL
            AND s.free > 0
          ORDER BY p.part_no
        `.pipe(readSheets);
        return rows.flatMap(({ fluteCode, deckle16ths, chop16ths, ...sheet }) => {
          const grade = parseStockGrade(sheet.materialGrade, fluteCode);
          if (grade === null || !stockBoardMatches(query, grade)) return [];
          return [
            new StockSheet({
              ...sheet,
              sheetW: deckle16ths / 16,
              sheetL: chop16ths / 16,
              locations: [...new Set(sheet.locations)],
            }),
          ];
        });
      });

      return { list };
    }),
  },
) {
  static readonly layer = Layer.effect(StockSheetRepo, StockSheetRepo.make);
}
