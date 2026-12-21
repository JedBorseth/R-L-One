import type { BoardSpec } from "../Quote.ts";
import type { BoardPricer } from "./board.ts";
import { parseStockGrade } from "./stock-sheets.ts";

/**
 * A stock sheet's buying price from its supplier's board price book (Trello card 66: the price
 * "isn't coming up" on Board stock's re-order). Board POs price a grade from the supplier's own
 * price bands (`supplier_material_price_bands`); a supplier with none for the grade is priced
 * from the rl-erp price book linked to it instead (Setup › Board prices), as quotes are. Each of
 * the book's tiers becomes one area band, so the re-order review's tiers, next price break and
 * PO totals work as they do with the supplier's own bands. Pure.
 */

/** One price break from a book: from `fromFt2` of an order up to `toFt2`, at `pricePerMsf`. */
export interface BookPriceBand {
  readonly fromFt2: number;
  readonly toFt2: number;
  readonly pricePerMsf: number;
}

/** The last band's end: a price that holds for any order past the last tier. */
const ANY_AREA = 9_999_999;
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * The quote board a stock sheet is, to price it from a book: its grade read as `parseStockGrade`
 * reads it (kraft unless the grade names a white or coated liner), its size for small-sheet
 * adders. null when the grade is not plain board a book lists (WRA, wax, a customer's name) or
 * names no flute.
 */
export const stockSheetBoardSpec = (input: {
  readonly grade: string;
  readonly fluteCode: string | null;
  readonly sheetW: number;
  readonly sheetL: number;
  readonly bookCode: string;
}): BoardSpec | null => {
  const g = parseStockGrade(input.grade, input.fluteCode);
  if (!g || g.flute === null || g.wall === null) return null;
  return {
    wall: g.wall,
    flute: g.flute,
    grade: g.grade,
    liner: g.liner,
    upgrades: {},
    sheetW: input.sheetW,
    sheetL: input.sheetL,
    supplier: input.bookCode,
  };
};

/**
 * The book's price breaks for `spec`, in `currency` (the supplier's on the PO): the book's own
 * price when it is in that currency, else converted at `fxUSDCAD`. Tiers the book cannot price
 * the board in are left out; an order under the lowest tier takes the lowest tier's price, as
 * quotes do. Empty when the book does not sell the board.
 */
export const bookPriceBands = (
  pricer: BoardPricer,
  spec: BoardSpec,
  bookCode: string,
  currency: string,
  fxUSDCAD: number,
): ReadonlyArray<BookPriceBand> => {
  const tiers = (pricer.priceTiers?.(spec, bookCode) ?? [])
    .filter((t) => t.res.ok && t.res.perMSF > 0)
    .sort((a, b) => a.tier.minMsf - b.tier.minMsf);
  const fx = fxUSDCAD > 0 ? fxUSDCAD : 1;
  const priceIn = (res: (typeof tiers)[number]["res"]) =>
    res.currency === currency
      ? res.perMSF
      : currency === "CAD"
        ? res.perMSFCAD
        : res.perMSFCAD / fx;
  return tiers.map((t, i) => {
    const next = tiers[i + 1];
    return {
      fromFt2: i === 0 ? 0 : t.tier.minMsf * 1000,
      toFt2: next ? next.tier.minMsf * 1000 : ANY_AREA,
      pricePerMsf: round2(priceIn(t.res)),
    };
  });
};
