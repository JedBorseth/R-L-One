import * as Schema from "effect/Schema";
import { roundLinePrice } from "./Spec.ts";

/**
 * Price units that count pieces, and those that measure something else (docs/sales.md, "How a
 * line is priced"). A line's quantity is in pieces, so a line, and an item, is only ever priced
 * each, per hundred, per 1,000 or as a lot. A price typed per MSF, per ft², per pound or per
 * pallet is turned into a price per 1,000 pieces from what one piece comes to; when that is not
 * on file the unit is refused.
 */

/** What one piece of a part comes to; null where it is not on file. */
export const PieceMeasures = Schema.Struct({
  /** Square feet of board in one: its blanks, or a stock sheet's size. */
  areaSqFt: Schema.NullOr(Schema.Number),
  weightLb: Schema.NullOr(Schema.Number),
  piecesPerPallet: Schema.NullOr(Schema.Number),
});
export type PieceMeasures = typeof PieceMeasures.Type;

/** A free-text line's, whose size nobody knows. */
export const NO_MEASURES: PieceMeasures = {
  areaSqFt: null,
  weightLb: null,
  piecesPerPallet: null,
};

/** A `unit` code, as much of it as pricing reads. */
export interface PriceUnit {
  readonly code: string;
  readonly unitType?: string | undefined;
  /** How many pieces one price covers: 1,000 for THO, 0 for a lot. An unknown unit counts as 1. */
  readonly perValue?: number | undefined;
}

/** Kinds of unit that measure what a line counts, rather than count pieces of it. */
const MEASURING: ReadonlySet<unknown> = new Set(["measure", "weight", "volume", "pallet"]);

/**
 * A unit from its code and attributes, as `listReferenceCodes` gives them. A unit that measures
 * covers one of itself, though the old system's table has a tonne as 1,000 (kg) and MSF as 1,000
 * (ft²). The SQL function `unit_per` is the same rule.
 */
export const priceUnitOf = (row: {
  readonly code: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}): PriceUnit => {
  const { unitType, perValue } = row.attributes;
  const per = typeof perValue === "number" ? perValue : undefined;
  return {
    code: row.code,
    unitType: typeof unitType === "string" ? unitType : undefined,
    perValue: per && MEASURING.has(unitType) ? 1 : per,
  };
};

/** Square feet in one of each area unit. */
const SQ_FT: ReadonlyMap<string, number> = new Map([
  ["MSF", 1000],
  ["FT2", 1],
  ["SQF", 1],
  ["SQFT", 1],
  ["M2", 10.7639104],
  ["SQM", 10.7639104],
]);

/** Pounds in a kilogram: a pallet type's weight is kept in kg, a shipment's in lb. */
export const LB_PER_KG = 2.20462262;

/**
 * A pallet type's weight as staff see and type it, pounds. It is kept in kilograms (the old
 * system's unit, `weightKg`), so a weight typed in pounds is read back as typed, to 0.01 lb.
 */
export const kgToLb = (kg: number) => Math.round(kg * LB_PER_KG * 100) / 100;
export const lbToKg = (lb: number) => lb / LB_PER_KG;

/** Pounds in one of each weight unit: a short ton, a metric tonne. */
const POUNDS: ReadonlyMap<string, number> = new Map([
  ["LB", 1],
  ["LBS", 1],
  ["KG", LB_PER_KG],
  ["KGS", LB_PER_KG],
  ["TON", 2000],
  ["TNE", 2204.62262],
]);

/** Pounds in one of a weight unit; null for a unit that is no weight. */
export const poundsIn = (unitCode: string): number | null => POUNDS.get(unitCode) ?? null;

const NOT_PIECES: ReadonlySet<string> = new Set(["measure", "weight", "volume", "pallet", "pcent"]);

/** Whether a unit counts pieces: each, per hundred, per 1,000, a lot. */
export const isPieceUnit = (unit: PriceUnit) =>
  !SQ_FT.has(unit.code) &&
  !POUNDS.has(unit.code) &&
  !(unit.unitType !== undefined && NOT_PIECES.has(unit.unitType));

/** The piece unit with a `perValue`; null when there is none of that size. */
export const pieceUnitFor = (perValue: number): string | null =>
  perValue === 0
    ? "LOT"
    : perValue === 1
      ? "EAC"
      : perValue === 100
        ? "HUN"
        : perValue === 1000
          ? "THO"
          : null;

/** Which of a piece's measures a unit prices by; null for a piece unit or one RL can't measure. */
export const measureOf = (unit: PriceUnit): keyof PieceMeasures | null =>
  SQ_FT.has(unit.code)
    ? "areaSqFt"
    : POUNDS.has(unit.code)
      ? "weightLb"
      : unit.unitType === "pallet"
        ? "piecesPerPallet"
        : null;

/** What a price is saved as. */
export interface LinePrice {
  readonly price: number;
  readonly priceUnitCode: string;
}

/**
 * A typed price as its line keeps it, to 3 decimals: as it is per a piece unit, else per 1,000
 * pieces from what one piece comes to ($50 per 1,000 ft² of a 32 ft² sheet is $1,600 per
 * 1,000). Null when the piece's area, weight or pallet quantity is not known.
 */
export const linePriceFrom = (
  price: number,
  unit: PriceUnit,
  measures: PieceMeasures,
): LinePrice | null => {
  if (isPieceUnit(unit)) return { price: roundLinePrice(price), priceUnitCode: unit.code };
  const measure = measureOf(unit);
  const each = measure === null ? null : measures[measure];
  if (measure === null || each === null || !(each > 0)) return null;
  const perPiece =
    measure === "piecesPerPallet"
      ? 1 / each
      : each / ((measure === "areaSqFt" ? SQ_FT : POUNDS).get(unit.code) ?? 1);
  return {
    price: roundLinePrice(((price * perPiece) / (unit.perValue || 1)) * 1000),
    priceUnitCode: "THO",
  };
};

const MISSING: Readonly<Record<keyof PieceMeasures, string>> = {
  areaSqFt: "blank size",
  weightLb: "weight",
  piecesPerPallet: "quantity per pallet",
};

/** Why `linePriceFrom` gave null, for the person who typed the price. */
export const unpriceable = (unit: PriceUnit, what: string | null) => {
  const measure = measureOf(unit);
  const instead = "price it each, per 1,000 or as a lot";
  return measure === null
    ? `${unit.code} does not price pieces: ${instead}`
    : what === null
      ? `a price per ${unit.code} needs an item with a ${MISSING[measure]}: ${instead}`
      : `${what} has no ${MISSING[measure]} on file, so it can't be priced per ${unit.code}: ${instead}`;
};
