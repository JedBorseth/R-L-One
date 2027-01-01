import * as Schema from "effect/Schema";
import { roundLinePrice } from "./Spec.ts";
import { unitPer } from "./UnitWords.ts";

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

/**
 * Codes that name one unit. The old system's table has several for some (EACH is EAC and EA, a
 * square metre M2, SM and SQM), and every one is on records. The first is the one RL One offers.
 */
const SAME_UNIT: ReadonlyArray<ReadonlyArray<string>> = [
  ["EAC", "EA", "PC", "PCS"],
  ["THO", "TH"],
  ["FT2", "SQF", "SQFT"],
  ["M2", "SQM", "SM"],
  ["LB", "LBS"],
  ["KG", "KGS"],
  ["PAL", "PLT"],
];
const FIRST_OF: ReadonlyMap<string, string> = new Map(
  SAME_UNIT.flatMap(([first = "", ...others]) => others.map((code) => [code, first] as const)),
);

/** A unit's code, or the one RL One offers when it has several: EAC for EA, M2 for SM. */
export const sameUnit = (code: string): string => FIRST_OF.get(code) ?? code;

/** The units to choose from, each once, by its usual code or by `current` where a record has that. */
export const unitsOnce = <U extends { readonly code: string }>(
  units: ReadonlyArray<U>,
  current?: string | null,
): ReadonlyArray<U> => {
  const codes = new Set(units.map((u) => u.code));
  const shown = (code: string) => {
    const unit = sameUnit(code);
    if (current != null && codes.has(current) && sameUnit(current) === unit) return current;
    if (codes.has(unit)) return unit;
    return units.find((u) => sameUnit(u.code) === unit)?.code;
  };
  return units.filter((u) => shown(u.code) === u.code);
};

/** Square feet in one of each area unit. */
const SQ_FT: ReadonlyMap<string, number> = new Map([
  ["MSF", 1000],
  ["FT2", 1],
  ["SQF", 1],
  ["SQFT", 1],
  ["M2", 10.7639104],
  ["SQM", 10.7639104],
  ["SM", 10.7639104],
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

/** The piece units every install has, known by their codes alone. */
const PIECES: ReadonlySet<string> = new Set(["EAC", "HUN", "THO", "LOT"]);

/**
 * Whether a unit counts pieces: each, per hundred, per 1,000, a lot. One that covers a single
 * something else (a case, a roll, a litre, a metre) does not, though the old system's table calls
 * it a quantity: billed by the piece, it would not charge what it says.
 */
export const isPieceUnit = (unit: PriceUnit) =>
  PIECES.has(sameUnit(unit.code)) ||
  (!SQ_FT.has(unit.code) &&
    !POUNDS.has(unit.code) &&
    !(unit.unitType !== undefined && NOT_PIECES.has(unit.unitType)) &&
    (unit.perValue ?? 1) !== 1);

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
 *
 * A price by measure is for one of its unit, as on a purchase: the unit table has a tonne as
 * 1,000 (kg) and an MSF as 1,000 (ft²), and its `perValue` only counts for units of pieces.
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
    price: roundLinePrice(price * perPiece * 1000),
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
    ? `a price ${unitPer(unit.code)} can't be worked out for pieces: ${instead}`
    : what === null
      ? `a price ${unitPer(unit.code)} needs an item with a ${MISSING[measure]}: ${instead}`
      : `${what} has no ${MISSING[measure]} on file, so it can't be priced ${unitPer(unit.code)}: ${instead}`;
};
