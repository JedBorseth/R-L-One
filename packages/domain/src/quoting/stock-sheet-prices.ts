import type { BoardSpec } from "../Quote.ts";
import type { BoardPricer } from "./board.ts";
import { parseStockGrade } from "./stock-grades.ts";

/**
 * A stock sheet's buying price from its supplier's board price book. Board POs price a grade from
 * the supplier's own price bands (`supplier_material_price_bands`); a supplier with none for it is
 * priced from the rl-erp book linked to it (Setup › Board prices), each tier one area band.
 */

export interface BookPriceBand {
  readonly fromFt2: number;
  readonly toFt2: number;
  readonly pricePerMsf: number;
}

/** Any order past the last tier. */
const ANY_AREA = 9_999_999;
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * With its size, for small-sheet adders. null when the grade is not plain board a book lists or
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
 * In the book's own currency. Tiers it cannot price the board in are left out; an order under the
 * lowest takes the lowest's price, as quotes do. Empty when the book does not sell the board.
 */
export const bookPriceBands = (
  pricer: BoardPricer,
  spec: BoardSpec,
  bookCode: string,
): { readonly currency: string; readonly bands: ReadonlyArray<BookPriceBand> } => {
  const tiers = (pricer.priceTiers?.(spec, bookCode) ?? [])
    .filter((t) => t.res.ok && t.res.perMSF > 0)
    .sort((a, b) => a.tier.minMsf - b.tier.minMsf);
  return {
    currency: tiers[0]?.res.currency ?? "CAD",
    bands: tiers.map((t, i) => {
      const next = tiers[i + 1];
      return {
        fromFt2: i === 0 ? 0 : t.tier.minMsf * 1000,
        toFt2: next ? next.tier.minMsf * 1000 : ANY_AREA,
        pricePerMsf: round2(t.res.perMSF),
      };
    }),
  };
};
