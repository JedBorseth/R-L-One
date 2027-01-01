import { sameUnit } from "./PriceUnit.ts";

/**
 * The words staff, customers and suppliers read for a unit. A unit's code (EAC, THO, TNE) is how
 * the old system and our exports name it, and is never shown: every screen, document, email and
 * message says a unit through this file (`apps/web/test/unit-words.test.tsx` checks).
 */
interface Words {
  /** One of them, and several, after a quantity: "1 case", "12 cases". */
  readonly one: string;
  readonly many: string;
  /** What one price is for, after a slash: "$12.00 / 1,000". */
  readonly of: string;
}

const counted = (of: string): Words => ({ one: "pc", many: "pcs", of });
const measured = (one: string, many = `${one}s`): Words => ({ one, many, of: one });

/** By the unit's usual code (`sameUnit`): EAC stands for EA too. */
const WORDS: ReadonlyMap<string, Words> = new Map([
  ["EAC", counted("each")],
  ["HUN", counted("100")],
  ["THO", counted("1,000")],
  ["TTH", counted("10,000")],
  ["HTH", counted("100,000")],
  ["LOT", counted("lot")],
  ["CAS", measured("case")],
  ["ROL", measured("roll")],
  ["RL", measured("roll")],
  ["SH", measured("sheet")],
  ["SET", measured("set")],
  ["BDL", measured("bundle")],
  ["PAL", measured("pallet")],
  ["MSF", measured("MSF", "MSF")],
  ["FT2", measured("sq ft", "sq ft")],
  ["M2", measured("sq m", "sq m")],
  ["MTR", measured("metre")],
  ["LTR", measured("litre")],
  ["LB", measured("lb", "lb")],
  ["KG", measured("kg", "kg")],
  ["TON", measured("ton")],
  ["TNE", measured("tonne")],
]);

/** A unit by its code, or with the name Setup gives it, for one the office added itself. */
export type NamedUnit = string | { readonly code: string; readonly description?: string };

const wordsOf = (unit: NamedUnit): Words => {
  const code = typeof unit === "string" ? unit : unit.code;
  const known = WORDS.get(sameUnit(code));
  if (known) return known;
  const name = (typeof unit === "string" ? "" : (unit.description ?? "")).trim();
  const own = name.replace(/^per\s+/i, "") || code;
  return measured(own, own);
};

/** After a quantity: "10 pcs", "1 pc", "12 cases", "1,200 lb". */
export const unitCount = (unit: NamedUnit, n = 2): string =>
  n === 1 ? wordsOf(unit).one : wordsOf(unit).many;

/** After a price and a slash: "$0.50 / each", "$12.00 / 1,000", "$900.00 / tonne". */
export const unitNoun = (unit: NamedUnit): string => wordsOf(unit).of;

/** After a price: "each", "per 1,000", "per tonne", "for the lot". */
export const unitPer = (unit: NamedUnit): string => {
  const of = unitNoun(unit);
  return of === "each" ? of : of === "lot" ? "for the lot" : `per ${of}`;
};

/** In a list to choose from, or on its own: "Each", "Per 1,000", "Per tonne", "For the lot". */
export const unitChoice = (unit: NamedUnit): string => {
  const per = unitPer(unit);
  return per.charAt(0).toUpperCase() + per.slice(1);
};
