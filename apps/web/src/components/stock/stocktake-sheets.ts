import type { StocktakeLine } from "@rl-one/domain";
import { qty } from "@/lib/format";

/**
 * A stocktake's count list, as its screen and its printed count sheets share it: which lines
 * a filter shows, the lines by count sheet, and what each sheet is worth. Pure.
 */

export type LineFilter = "all" | "uncounted" | "variances" | "moved";

export const lineFilters: Record<LineFilter, (line: StocktakeLine) => boolean> = {
  all: () => true,
  uncounted: (l) => l.countedQty === null,
  variances: (l) => l.variance !== null && l.variance !== 0,
  // Moved after it was counted, so its count may be out of date; or, not counted, since frozen.
  moved: (l) => l.movedSince !== null,
};

/** Lines grouped by count sheet, in sheet order; stock found during the count comes last. */
export const countSheets = (lines: ReadonlyArray<StocktakeLine>) => {
  const groups = new Map<number | null, Array<StocktakeLine>>();
  for (const line of lines) {
    const group = groups.get(line.sheetNo);
    if (group) group.push(line);
    else groups.set(line.sheetNo, [line]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER))
    .map(([sheetNo, sheetLines]) => ({ sheetNo, lines: sheetLines }));
};

/**
 * A quantity (2 decimals) times a unit cost (8 decimals, as `stocktake_lines.unit_cost` keeps an
 * average) in whole ten-billionths of a dollar, so a sheet's sum is exact and rounds to the same
 * cent as the server's figures above it.
 */
const exact = (quantity: number, unitCost: number) =>
  BigInt(Math.round(quantity * 100)) * BigInt(Math.round(unitCost * 100_000_000));

const CENT = 100_000_000n;

/** `exact` sums to the cent, half away from zero as the server rounds. */
const cents = (value: bigint) => {
  const abs = value < 0n ? -value : value;
  const whole = Number((abs + CENT / 2n) / CENT) / 100;
  return value < 0n && whole !== 0 ? -whole : whole;
};

export interface SheetValue {
  /** The frozen book stock. */
  readonly book: number;
  /** The stock counted; `null` while nothing on the sheet is counted. */
  readonly counted: number | null;
  /** What posting moves the stock value by: the lines' own figures added up. */
  readonly variance: number;
}

/**
 * What each count sheet is worth, its book and counted stock at book unit cost, as the old system's stocktake valuations
 * (`PCKp029`, `PCKp030`) total it: every line on the sheet, whatever the filter shows. Stock
 * found during the count is under `null`.
 */
export const sheetValues = (lines: ReadonlyArray<StocktakeLine>) => {
  const sums = new Map<
    number | null,
    { book: bigint; counted: bigint | null /** In cents. */; variance: number }
  >();
  for (const line of lines) {
    const sum = sums.get(line.sheetNo) ?? { book: 0n, counted: null, variance: 0 };
    sum.book += exact(line.bookQty, line.unitCost);
    if (line.countedQty !== null) {
      sum.counted = (sum.counted ?? 0n) + exact(line.countedQty, line.unitCost);
    }
    sum.variance += Math.round((line.varianceValue ?? 0) * 100);
    sums.set(line.sheetNo, sum);
  }
  const values = new Map<number | null, SheetValue>();
  for (const [sheetNo, sum] of sums) {
    values.set(sheetNo, {
      book: cents(sum.book),
      counted: sum.counted === null ? null : cents(sum.counted),
      variance: sum.variance / 100,
    });
  }
  return values;
};

export const signed = (value: number | null) =>
  value === null ? "—" : value > 0 ? `+${qty(value)}` : qty(value);
