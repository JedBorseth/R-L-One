import { num, priceBreaks, r2, roundUnitPrice } from "./common.ts";
import type { CalcColumn, CalcResult } from "./types.ts";

/**
 * A quote's saved prices beside what it works out at today's costs (docs/quoting.md, "Saved
 * prices"). A quote is worth what it was saved, listed and sent at: opened later it shows those,
 * and says what today's costs would make of it. Pure functions.
 */

/** A break as it was saved. */
export interface SavedBreak {
  readonly quantity: number;
  readonly unitCost: number | null;
  readonly calcUnitPrice: number | null;
  readonly unitPrice: number | null;
  readonly priceOverride: boolean;
  readonly total: number | null;
  readonly deliveredUnitPrice?: number | null;
  readonly atMinimum?: boolean | undefined;
}

/** A break whose price today's costs would change. */
export interface MovedPrice {
  readonly quantity: number;
  readonly saved: number;
  readonly now: number;
}

/** Prices each are to 3 decimals, so less than half of one is rounding. */
const ROUNDING = 0.0006;

const at = (breaks: ReadonlyArray<SavedBreak>, quantity: number) =>
  breaks.find((b) => Math.abs(b.quantity - quantity) < 0.005);

/**
 * The saved prices `result` (the quote as saved, worked out today) no longer gives. A typed price
 * stands whatever the costs do, so it is never one of them.
 */
export const movedPrices = (
  saved: ReadonlyArray<SavedBreak>,
  result: CalcResult,
  overrides: Readonly<Record<string, number>>,
): ReadonlyArray<MovedPrice> =>
  priceBreaks(result, overrides).flatMap((now) => {
    const was = at(saved, now.quantity);
    return was === undefined ||
      was.unitPrice === null ||
      was.priceOverride ||
      now.priceOverride ||
      Math.abs(was.unitPrice - now.unitPrice) <= ROUNDING
      ? []
      : [{ quantity: now.quantity, saved: was.unitPrice, now: now.unitPrice }];
  });

/** `result` with each column at the cost and price it was saved with. */
export const resultAsSaved = (
  result: CalcResult,
  saved: ReadonlyArray<SavedBreak>,
): CalcResult => ({
  ...result,
  columns: result.columns.map((col): CalcColumn => {
    const was = at(saved, col.qty);
    if (was === undefined || was.calcUnitPrice === null) return col;
    // A minimum's total is what was charged. Only a minimum is saved to four decimals.
    const minimum =
      roundUnitPrice(was.calcUnitPrice) !== was.calcUnitPrice ||
      (was.atMinimum === true && !was.priceOverride);
    const cost = was.unitCost ?? col.costPerPc;
    const freight =
      was.deliveredUnitPrice == null || was.unitPrice === null
        ? null
        : was.deliveredUnitPrice - was.unitPrice;
    return {
      ...col,
      costPerPc: cost,
      pricePerPc: was.calcUnitPrice,
      total:
        minimum && !was.priceOverride && was.total !== null
          ? was.total
          : r2(was.calcUnitPrice * col.qty),
      marginPct: was.calcUnitPrice > 0 ? (1 - cost / was.calcUnitPrice) * 100 : 0,
      values: {
        ...col.values,
        minApplied: minimum ? 1 : 0,
        // The saved delivered price is to 3 decimals: today's freight stands when it is the same.
        ...(freight === null || Math.abs(freight - num(col.values.freightPc as number)) < 0.001
          ? {}
          : { freightPc: freight }),
      },
    };
  }),
});
