import { type BoardPriceBand, sheetFt2Of } from "./BoardOrder.ts";
import { roundPrice } from "./Purchasing.ts";

/**
 * What a supplier's answer to a quote request comes to on a purchase order, and in the prices
 * kept for the supplier (docs/api-phase-1.md, "Supplier quote requests"). Pure.
 */

/** How many a unit's price is for; none for a unit that isn't a count. */
const PIECES: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000 };

/** The last band of a price that is the same for every order size, ft². */
export const ANY_ORDER_FT2 = 9_999_999;

interface AnsweredPrice {
  readonly quantity: number;
  readonly unitCode: string;
  readonly priceUnitCode: string;
  readonly price: number;
}

/** A price for sheets of a size, per MSF; null when its unit says nothing about sheets or area. */
export const boardPerMsf = (
  b: AnsweredPrice,
  sheet: { readonly width16ths: number; readonly length16ths: number },
): number | null => {
  if (b.priceUnitCode === "MSF") return roundPrice(b.price);
  if (b.priceUnitCode === "FT2") return roundPrice(b.price * 1000);
  const pieces = b.priceUnitCode === "LOT" ? b.quantity : PIECES[b.priceUnitCode];
  if (pieces === undefined || !(pieces > 0)) return null;
  return roundPrice((b.price / pieces / sheetFt2Of(sheet.width16ths, sheet.length16ths)) * 1000);
};

/**
 * The order line for anything but board: counted in the unit it is priced in, so 5,000 pieces at
 * a price per 1,000 are 5 thousands. A price for the lot is one lot, or with `perPiece` each
 * piece's share of it, for goods counted into stock.
 */
export const answeredLine = (
  b: AnsweredPrice,
  perPiece = false,
): { readonly quantity: number; readonly unitCode: string; readonly price: number } | null => {
  if (b.unitCode === b.priceUnitCode) {
    return { quantity: b.quantity, unitCode: b.unitCode, price: b.price };
  }
  const counted = PIECES[b.unitCode];
  if (counted === undefined) return null;
  const pieces = b.quantity * counted;
  if (b.priceUnitCode === "LOT") {
    return perPiece
      ? { quantity: pieces, unitCode: "EAC", price: roundPrice(b.price / pieces) }
      : { quantity: 1, unitCode: "LOT", price: b.price };
  }
  const priced = PIECES[b.priceUnitCode];
  return priced === undefined
    ? null
    : { quantity: pieces / priced, unitCode: b.priceUnitCode, price: b.price };
};

/** The band an order of `ft2` is priced in (`bandPrice`'s reading of gaps); -1 with no bands. */
export const bandOf = (bands: ReadonlyArray<BoardPriceBand>, ft2: number): number =>
  Math.max(
    bands.findLastIndex((b) => b.fromFt2 <= ft2 + 1e-6),
    bands.length > 0 ? 0 : -1,
  );

/**
 * The bands with the price for orders of `ft2` changed. Only the band such an order falls in:
 * what the supplier charges for other sizes of order wasn't asked. One price for every order
 * when there were none.
 */
export const withBandPrice = (
  bands: ReadonlyArray<BoardPriceBand>,
  ft2: number,
  pricePerMsf: number,
): ReadonlyArray<BoardPriceBand> => {
  const sorted = [...bands].sort((a, b) => a.fromFt2 - b.fromFt2);
  const at = bandOf(sorted, ft2);
  return at < 0
    ? [{ fromFt2: 0, toFt2: ANY_ORDER_FT2, pricePerMsf }]
    : sorted.map((b, i) => (i === at ? { ...b, pricePerMsf } : b));
};
