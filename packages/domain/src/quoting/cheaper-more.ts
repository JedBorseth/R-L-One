import { intText, num, roundUnitPrice } from "./common.ts";
import type { BaseInputs, CalcColumn, CalcResult } from "./types.ts";

/**
 * A break whose total is more than a larger quantity's (docs/quoting.md, "When more costs less"),
 * from the small-run rules or a board price step. The sums are right; whoever sends the quote
 * should know.
 */
export interface CheaperQuantity {
  /** The dearer break. */
  readonly columnKey: string;
  /** The smallest larger quantity found that costs less in total. */
  readonly qty: number;
  readonly pricePerPc: number;
  readonly total: number;
  readonly saves: number;
  readonly why: string;
}

/** How far above a break to look. */
const STEPS = [1.03, 1.06, 1.1, 1.15, 1.2, 1.3, 1.4, 1.5, 1.7, 2];

/** As the customer reads it, from the price to 3 decimals. */
const totalOf = (c: CalcColumn) =>
  c.values.minApplied === 1 ? c.total : roundUnitPrice(c.pricePerPc) * c.qty;

/** More than a dollar, and more than the price's third decimal can make by itself. */
const isLess = (more: CalcColumn, than: CalcColumn) =>
  more.qty > than.qty &&
  more.unpriced === undefined &&
  totalOf(than) - totalOf(more) >= Math.max(1, 0.0005 * (more.qty + than.qty));

const valuesNamed = (c: CalcColumn, name: RegExp) =>
  Object.entries(c.values).filter(([key, v]) => name.test(key) && v !== null && v !== "");

const whyLess = (than: CalcColumn, more: CalcColumn, smallSqft: number): string => {
  const at = intText(than.qty);
  const past = intText(more.qty);
  if (valuesNamed(than, /rule$/i).length > valuesNamed(more, /rule$/i).length) {
    return `${at} is a small run, under ${intText(smallSqft)} sq ft of board: a dearer board price, more waste, longer set-up and a handling charge. ${past} is past it.`;
  }
  for (const [key, was] of valuesNamed(than, /perMSF$/)) {
    const now = more.values[key];
    if (typeof was === "number" && typeof now === "number" && now < was - 0.005) {
      return `The board's price drops from $${was.toFixed(2)} to $${now.toFixed(2)} per MSF by ${past}.`;
    }
  }
  return `A price step between ${at} and ${past} takes off more than the extra pieces cost.`;
};

/** Each break with the smallest larger quantity that costs less. Only for breaks by quantity. */
export const cheaperQuantities = <I extends BaseInputs>(
  inputs: I,
  result: CalcResult,
  price: (inputs: I) => CalcResult,
  smallSqft: number,
): ReadonlyArray<CheaperQuantity> => {
  if (inputs.columns.mode !== "qty") return [];
  const at = (col: CalcColumn, quantities: ReadonlyArray<number>) =>
    price({
      ...inputs,
      gpByCol: Object.fromEntries(quantities.map((q) => [`q${q}`, col.gpPct])),
      columns: { mode: "qty", values: quantities },
    }).columns;
  const out: Array<CheaperQuantity> = [];
  for (const col of result.columns) {
    if (!(col.qty > 0) || col.unpriced !== undefined || !(num(col.total) > 0)) continue;
    const quantities = [...new Set(STEPS.map((s) => Math.ceil(col.qty * s)))].filter(
      (q) => q > col.qty,
    );
    let found = at(col, quantities).find((c) => isLess(c, col));
    if (found) {
      // The step is between the last quantity that is not cheaper and this one.
      const first = found.qty;
      let low = Math.max(col.qty, ...quantities.filter((q) => q < first));
      while (found.qty - low > 1) {
        const mid = Math.floor((low + found.qty) / 2);
        const there = at(col, [mid])[0];
        if (there && isLess(there, col)) found = there;
        else low = mid;
      }
    } else {
      found = result.columns.find((c) => isLess(c, col));
    }
    if (!found) continue;
    out.push({
      columnKey: col.key,
      qty: found.qty,
      pricePerPc: roundUnitPrice(found.pricePerPc),
      total: totalOf(found),
      saves: totalOf(col) - totalOf(found),
      why: whyLess(col, found, smallSqft),
    });
  }
  return out;
};
