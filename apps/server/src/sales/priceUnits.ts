import {
  isPieceUnit,
  type LinePrice,
  linePriceFrom,
  NO_MEASURES,
  PieceMeasures,
  type PriceUnit,
  pieceUnitFor,
  unpriceable,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { BOX_BLANK_AREA } from "../production/pieces.ts";

/**
 * Price units on a line (docs/sales.md, "How a line is priced"): lines are kept per a number of
 * pieces, and a price typed per area, weight or pallet is converted on its way in.
 */

const decodeUnits = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      code: Schema.String,
      unitType: Schema.NullOr(Schema.String),
      perValue: Schema.NullOr(Schema.Number),
    }),
  ),
);
const decodeMeasures = Schema.decodeUnknownEffect(Schema.Array(PieceMeasures));

/** Units in nearly every line, known without a query. */
const PIECE_UNITS: ReadonlySet<string> = new Set(["EAC", "HUN", "THO", "LOT"]);

const findUnit = (sql: SqlClient.SqlClient, code: string) =>
  sql`
    SELECT code, attributes->>'unitType' AS "unitType",
           (attributes->>'perValue')::float8 AS "perValue"
    FROM reference_codes WHERE kind = 'unit' AND code = ${code}
  `.pipe(
    Effect.flatMap(decodeUnits),
    Effect.map(
      ([row]): PriceUnit => ({
        code,
        unitType: row?.unitType ?? undefined,
        perValue: row?.perValue ?? undefined,
      }),
    ),
    Effect.orDie,
  );

/**
 * The unit to keep for quantities counted in `code`: itself when it counts pieces, else the
 * piece unit of the same size (PAL each, MSF per 1,000), so the line comes to the same money.
 * For a price per piece that carries an old unit, and a charge whose quantity is in its unit.
 */
export const asPieceUnit = (sql: SqlClient.SqlClient, code: string): Effect.Effect<string> =>
  PIECE_UNITS.has(code)
    ? Effect.succeed(code)
    : findUnit(sql, code).pipe(
        Effect.map((unit) =>
          isPieceUnit(unit) ? code : (pieceUnitFor(unit.perValue ?? 1) ?? code),
        ),
      );

/** Refuses a unit that does not count pieces, for an item's price unit. */
export const requirePieceUnit = Effect.fn("priceUnits.requirePieceUnit")(function* (
  sql: SqlClient.SqlClient,
  code: string,
) {
  if (PIECE_UNITS.has(code) || isPieceUnit(yield* findUnit(sql, code))) return;
  return yield* new ValidationFailed({
    message: `An item is priced each, per hundred, per 1,000 or as a lot, not per ${code}`,
  });
});

/**
 * What one of a part comes to: a finished item from its version's blanks, board weight and
 * pallet quantity, a stock sheet from its size. A laminated item's weight is not known here:
 * its inner board is another material.
 */
export const partMeasures = (
  sql: SqlClient.SqlClient,
  partId: number | null,
): Effect.Effect<PieceMeasures> =>
  partId === null
    ? Effect.succeed(NO_MEASURES)
    : sql`
        SELECT a.sq_ft::float8 AS "areaSqFt",
               (CASE WHEN coalesce(v.inner_blank_width_16ths, 0) = 0
                     THEN a.sq_ft * nullif(coalesce(sm.lbs_per_msf, bm.lbs_per_msf, m.lbs_per_msf), 0)
                          / 1000 END)::float8 AS "weightLb",
               nullif(v.pallet_qty, 0)::float8 AS "piecesPerPallet"
        FROM parts p
        LEFT JOIN spec_versions v ON v.id = p.spec_version_id
        LEFT JOIN supplier_materials s ON s.id = v.supplier_material_id
        LEFT JOIN materials sm ON sm.id = s.material_id
        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
        LEFT JOIN materials bm ON bm.id = bp.material_id
        LEFT JOIN materials m ON m.id = p.material_id
        -- Square sixteenths of an inch to square feet: / (16 x 16 x 144).
        CROSS JOIN LATERAL (
          SELECT nullif(CASE WHEN v.id IS NOT NULL THEN ${sql.literal(BOX_BLANK_AREA)}
                             ELSE coalesce(p.deckle_16ths::numeric * p.chop_16ths, 0) END, 0)
                 / 36864.0 AS sq_ft
        ) a
        WHERE p.id = ${partId}
      `.pipe(
        Effect.flatMap(decodeMeasures),
        Effect.map((rows) => rows[0] ?? NO_MEASURES),
        Effect.orDie,
      );

/**
 * A typed price and its unit as the line keeps them (`linePriceFrom`). Refuses a unit whose
 * conversion is not on file, rather than bill it as pieces. `where` names the line in the
 * message ("Line 2"), `partNo` the item (null for a line without one).
 */
export const typedLinePrice = Effect.fn("priceUnits.typedLinePrice")(function* (
  sql: SqlClient.SqlClient,
  typed: LinePrice & {
    readonly partId: number | null;
    readonly partNo: string | null;
    readonly where: string;
  },
) {
  const unit: PriceUnit = PIECE_UNITS.has(typed.priceUnitCode)
    ? { code: typed.priceUnitCode }
    : yield* findUnit(sql, typed.priceUnitCode);
  const measures = isPieceUnit(unit) ? NO_MEASURES : yield* partMeasures(sql, typed.partId);
  const priced = linePriceFrom(typed.price, unit, measures);
  if (priced === null) {
    return yield* new ValidationFailed({
      message: `${typed.where}: ${unpriceable(unit, typed.partNo)}`,
    });
  }
  return priced;
});
