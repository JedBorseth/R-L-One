/** For order lines from `fromFt2` to `toFt2`. */
export interface BoardPriceBand {
  readonly fromFt2: number;
  readonly toFt2: number;
  readonly pricePerMsf: number;
}

/** For one grade. */
export interface BoardSupplierTerms {
  readonly supplierCode: string;
  readonly supplierName: string;
  /** Of `bands` and `smallOrderPremium`; Canadian dollars when absent. */
  readonly currencyCode?: string;
  /** Canadian dollars per one unit of `currencyCode`; null when there is no rate for it. */
  readonly exchangeRate?: number | null;
  readonly bands: ReadonlyArray<BoardPriceBand>;
  /** 0 = none. */
  readonly minMsf: number;
  /** Per order under the minimum; null = not known. */
  readonly smallOrderPremium: number | null;
  /** Over or under, %. */
  readonly tolerancePct: number;
  /** It prices a grade with no `bands`; null for none. */
  readonly priceBookCode?: string | null;
}

const EPS = 1e-9;
const round2 = (v: number) => Math.round(v * 100) / 100;

export const sheetFt2Of = (deckle16ths: number, chop16ths: number) =>
  (deckle16ths * chop16ths) / 256 / 144;

/** Thousands of ft². */
export const boardMsf = (sheets: number, sheetFt2: number) => (sheets * sheetFt2) / 1000;

/**
 * The last band starting at or below `ft2`, so a gap between bands keeps the lower band's price,
 * and an order above the last band its price. Null with no bands.
 */
export const bandPrice = (bands: ReadonlyArray<BoardPriceBand>, ft2: number): number | null => {
  const sorted = [...bands].sort((a, b) => a.fromFt2 - b.fromFt2);
  if (sorted.length === 0) return null;
  let price = sorted[0]!.pricePerMsf;
  for (const band of sorted) {
    if (band.fromFt2 <= ft2 + EPS) price = band.pricePerMsf;
  }
  return price;
};

export const boardLineValue = (sheets: number, sheetFt2: number, pricePerMsf: number) =>
  round2(boardMsf(sheets, sheetFt2) * pricePerMsf);

export const boardQuote = (
  terms: BoardSupplierTerms | undefined,
  sheets: number,
  sheetFt2: number,
): { readonly pricePerMsf: number | null; readonly value: number | null } => {
  const price = terms ? bandPrice(terms.bands, sheets * sheetFt2) : null;
  return {
    pricePerMsf: price,
    value: price === null ? null : boardLineValue(sheets, sheetFt2, price),
  };
};

export const boardRateToCad = (
  terms: Pick<BoardSupplierTerms, "currencyCode" | "exchangeRate">,
): number | null =>
  (terms.currencyCode ?? "CAD") === "CAD" ? 1 : terms.exchangeRate ? terms.exchangeRate : null;

/** Undefined when none has a price. */
export const cheapestInCad = <
  A extends {
    readonly terms: Pick<BoardSupplierTerms, "currencyCode" | "exchangeRate">;
    readonly value: number | null;
  },
>(
  priced: ReadonlyArray<A>,
): A | undefined => {
  const cad = (p: A) => (p.value ?? 0) * (boardRateToCad(p.terms) ?? Number.POSITIVE_INFINITY);
  return priced.filter((p) => p.value !== null).sort((a, b) => cad(a) - cad(b))[0];
};

const dollars = (v: number) =>
  `$${v.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/**
 * "$60.00", and "$60.00 USD ($82.80 CAD)" when it is not in Canadian dollars (without the Canadian
 * figure when there is no rate).
 */
export const moneyText = (
  v: number,
  inCurrency?: Pick<BoardSupplierTerms, "currencyCode" | "exchangeRate">,
) => {
  const code = inCurrency?.currencyCode ?? "CAD";
  if (code === "CAD") return dollars(v);
  const rate = inCurrency?.exchangeRate;
  return `${dollars(v)} ${code}${rate ? ` (${dollars(v * rate)} CAD)` : ""}`;
};
