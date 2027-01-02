import {
  isPieceUnit,
  type LinePrice,
  linePriceFrom,
  NO_MEASURES,
  PieceMeasures,
  type PriceUnit,
  unpriceable,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { pieceMeasures } from "../production/pieceMeasures.ts";
import { invalid } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";

/**
 * Lines are kept per a number of pieces; a price per area, weight or pallet is converted on its way
 * in.
 */

const readUnits = rowsOf({
  unitType: Schema.NullOr(Schema.String),
  perValue: Schema.NullOr(Schema.Number),
});
const readMeasures = rowsAs(PieceMeasures);

/** Units in nearly every line, known without a query. */
const PIECE_UNITS: ReadonlySet<string> = new Set(["EAC", "HUN", "THO", "LOT"]);

const findUnit = (sql: SqlClient.SqlClient, code: string) =>
  sql`
    SELECT attributes->>'unitType' AS "unitType", unit_per(code)::float8 AS "perValue"
    FROM reference_codes WHERE kind = 'unit' AND code = ${code}
  `.pipe(
    readUnits,
    Effect.map(
      ([row]): PriceUnit => ({
        code,
        unitType: row?.unitType ?? undefined,
        perValue: row?.perValue ?? undefined,
      }),
    ),
  );

const pieceUnitOr = (
  sql: SqlClient.SqlClient,
  code: string,
  otherwise: (unit: PriceUnit) => string,
) =>
  PIECE_UNITS.has(code)
    ? Effect.succeed(code)
    : findUnit(sql, code).pipe(Effect.map((unit) => (isPieceUnit(unit) ? code : otherwise(unit))));

/**
 * Its quantity is in its own unit, so one that measures is billed each and comes to the same money.
 */
export const chargeUnit = (sql: SqlClient.SqlClient, code: string) =>
  pieceUnitOr(sql, code, (unit) => (unit.perValue === 0 ? "LOT" : "EAC"));

/** One that measures prices it per 1,000 pieces, as `typedLinePrice` does. */
export const asPieceUnit = (sql: SqlClient.SqlClient, code: string) =>
  pieceUnitOr(sql, code, () => "THO");

export const requirePieceUnit = Effect.fn("priceUnits.requirePieceUnit")(function* (
  sql: SqlClient.SqlClient,
  code: string,
) {
  if (PIECE_UNITS.has(code) || isPieceUnit(yield* findUnit(sql, code))) return;
  return yield* invalid(
    `An item is priced each, per hundred, per 1,000 or as a lot, not per ${code}`,
  );
});

/** A laminated item's weight is not known here: its inner board is another material. */
export const partMeasures = (sql: SqlClient.SqlClient, partId: number | null) =>
  partId === null
    ? Effect.succeed(NO_MEASURES)
    : sql`
        SELECT pm.sq_ft::float8 AS "areaSqFt", pm.weight_lb::float8 AS "weightLb",
               pm.pallet_qty::float8 AS "piecesPerPallet"
        FROM (SELECT ${partId}::int AS id) x
        CROSS JOIN LATERAL (${sql.literal(pieceMeasures("x.id"))}) pm
      `.pipe(
        readMeasures,
        Effect.map(([measures]) => measures ?? NO_MEASURES),
      );

/**
 * Refuses a unit whose conversion is not on file, rather than bill it as pieces. `where` names the
 * line in the message.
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
    return yield* invalid(`${typed.where}: ${unpriceable(unit, typed.partNo)}`);
  }
  return priced;
});
