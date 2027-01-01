import { inchesText } from "./Inches.ts";
import type { SpecPartition } from "./PartitionPieces.ts";
import { partitionsOnSheet } from "./PartitionSheets.ts";
import { stockSheetFit } from "./quoting/stock-sheets.ts";

/**
 * Job board ordering (go-live questionnaire U1 and U2, 2026-12-14): RL One proposes a board PO
 * line for each job that needs sheets, a buyer reviews it and confirms. The proposal orders
 * exactly the sheets the job needs, with no waste allowance, and these hints tell the buyer
 * when ordering differently would pay. A hint is never applied by itself.
 *
 * The owner: "usually order the amount that is needed only and supplier could ship plus or
 * minus 10% sometimes I add a few sheets if it is close to a price break. or to me minimum which
 * is 5MSF. some orders can be done smaller but there is usually a premium price. often stock
 * sheets will work out better depending on the waste % of the stock sheet".
 *
 * Pure functions, shared by the server (which returns the hints with each proposal) and the
 * web app (which works them out again as the buyer changes a quantity or supplier).
 */

/** A supplier's price for orders from `fromFt2` to `toFt2` (ft² on the order line), per MSF. */
export interface BoardPriceBand {
  readonly fromFt2: number;
  readonly toFt2: number;
  readonly pricePerMsf: number;
}

/** What a supplier charges for a grade and its board-order terms. */
export interface BoardSupplierTerms {
  readonly supplierCode: string;
  readonly supplierName: string;
  /** The currency of `bands` and `smallOrderPremium`; Canadian dollars when absent. */
  readonly currencyCode?: string;
  /**
   * Canadian dollars per one unit of `currencyCode`, to compare suppliers in; null when there is
   * no rate for it.
   */
  readonly exchangeRate?: number | null;
  readonly bands: ReadonlyArray<BoardPriceBand>;
  /** Order minimum, MSF; 0 = none. */
  readonly minMsf: number;
  /** Per order under the minimum; null = not known. */
  readonly smallOrderPremium: number | null;
  /** How far the supplier may ship over or under, %. */
  readonly tolerancePct: number;
  /** The price book linked to the supplier, which prices a grade with no `bands`; null for none. */
  readonly priceBookCode?: string | null;
}

/** A stock sheet of the job's grade with free stock. */
export interface BoardStockSheet {
  readonly partId: number;
  readonly partNo: string;
  /** Deckle and chop, inches. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** Free sheets: on pallets not allocated to a job. */
  readonly onHand: number;
  /** What one sheet cost (its free pallets' average, else the part's sheet cost); 0 = unknown. */
  readonly unitCost: number;
}

export type BoardHintKind =
  | "no_price"
  | "below_minimum"
  | "price_break"
  | "cheaper_supplier"
  | "stock_sheet"
  | "tolerance";

export interface BoardHint {
  readonly kind: BoardHintKind;
  readonly message: string;
  /** The sheets to order if the buyer takes the hint; null when it is not about the quantity. */
  readonly quantity: number | null;
  /** The supplier to order from if the buyer takes the hint. */
  readonly supplierCode: string | null;
  /**
   * What taking the hint saves against the line as proposed, in Canadian dollars (negative: it
   * costs more).
   */
  readonly saving: number | null;
  /** Stock sheet hints: the stock board part to use instead. */
  readonly partId: number | null;
}

export interface BoardHintInput {
  /** Sheets on the line. */
  readonly sheets: number;
  /** Area of one sheet, ft². */
  readonly sheetFt2: number;
  /** The job's quantity and blank (inches), for laying it out on a stock sheet. */
  readonly jobQuantity: number;
  readonly blankW: number;
  readonly blankL: number;
  /** The blank may turn on a stock sheet (die cut). */
  readonly rotate: boolean;
  /** A partition's pieces, which say how many of it a stock sheet gives; null for a box. */
  readonly partition?: SpecPartition | null;
  /** The line's supplier; undefined when none is chosen. */
  readonly supplier: BoardSupplierTerms | undefined;
  /**
   * Price per MSF on the line (typed, or the last one paid); defaults to the supplier's price for
   * the quantity. The line has no price only when there is neither.
   */
  readonly pricePerMsf?: number | null;
  /** Every supplier that sells the grade. */
  readonly suppliers: ReadonlyArray<BoardSupplierTerms>;
  readonly stockSheets: ReadonlyArray<BoardStockSheet>;
  /** MSF of other lines going to the same supplier on the same order (counts to its minimum). */
  readonly otherMsf?: number;
}

const EPS = 1e-9;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Area of a deckle x chop sheet given in sixteenths of an inch, ft². */
export const sheetFt2Of = (deckle16ths: number, chop16ths: number) =>
  (deckle16ths * chop16ths) / 256 / 144;

/** MSF (thousands of ft²) of `sheets` sheets. */
export const boardMsf = (sheets: number, sheetFt2: number) => (sheets * sheetFt2) / 1000;

/**
 * The price per MSF for an order line of `ft2`: the band it falls in (the last band starting
 * at or below it, so a gap between bands keeps the lower band's price, and an order above the
 * last band keeps the last price). null when the supplier has no bands.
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

/** A board line's value: sheets x ft² per sheet x price per MSF / 1000, to the cent. */
export const boardLineValue = (sheets: number, sheetFt2: number, pricePerMsf: number) =>
  round2(boardMsf(sheets, sheetFt2) * pricePerMsf);

/** The supplier's price and value for `sheets`; null price when it has none. */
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

/** Canadian dollars per one unit of a supplier's currency; null when there is no rate. */
export const boardRateToCad = (
  terms: Pick<BoardSupplierTerms, "currencyCode" | "exchangeRate">,
): number | null =>
  (terms.currencyCode ?? "CAD") === "CAD" ? 1 : terms.exchangeRate ? terms.exchangeRate : null;

/** The supplier that sells at the least in Canadian dollars; undefined when none has a price. */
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
 * A sum in a hint: "$60.00", and "$60.00 USD ($82.80 CAD)" when it is not in Canadian dollars
 * (without the Canadian figure when there is no rate).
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
const count = (v: number) => Math.round(v).toLocaleString("en-CA");
const msfText = (v: number) =>
  `${round3(v).toLocaleString("en-CA", { maximumFractionDigits: 3 })} MSF`;
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

const hint = (h: Partial<BoardHint> & Pick<BoardHint, "kind" | "message">): BoardHint => ({
  quantity: null,
  supplierCode: null,
  saving: null,
  partId: null,
  ...h,
});

/** The small-order premium a supplier adds to an order of `orderMsf`; 0 when none is known. */
const premiumOn = (terms: BoardSupplierTerms, orderMsf: number) =>
  orderMsf > 0 && orderMsf < terms.minMsf - EPS ? (terms.smallOrderPremium ?? 0) : 0;

/** The fewest sheets whose area reaches `ft2`. */
const sheetsFor = (ft2: number, sheetFt2: number) =>
  sheetFt2 > 0 ? Math.max(0, Math.ceil(ft2 / sheetFt2 - EPS)) : 0;

/**
 * What the buyer should know about a proposed board line, most useful first: a missing price,
 * an order under the supplier's minimum, a few more sheets reaching a cheaper price break, a
 * cheaper supplier, a stock sheet that works out cheaper, and the supplier's shipping tolerance.
 */
export const boardOrderHints = (input: BoardHintInput): ReadonlyArray<BoardHint> => {
  const { sheets, sheetFt2, supplier } = input;
  const hints: Array<BoardHint> = [];
  if (!(sheets > 0) || !(sheetFt2 > 0)) return hints;
  const ft2 = sheets * sheetFt2;
  const msf = ft2 / 1000;
  const listPrice = supplier ? bandPrice(supplier.bands, ft2) : null;
  const price = input.pricePerMsf ?? listPrice;
  const value = price === null ? null : boardLineValue(sheets, sheetFt2, price);
  // Its own prices are in the supplier's currency; suppliers and stock compare in Canadian.
  const rate = supplier ? boardRateToCad(supplier) : 1;
  const inCad = (v: number) => (rate === null ? null : round2(v * rate));
  const own = (v: number) => moneyText(v, supplier ?? undefined);
  const valueCad = value === null ? null : inCad(value);

  if (supplier && price === null) {
    hints.push(
      hint({
        kind: "no_price",
        message:
          `${supplier.supplierName} has no price on file for this grade, and ` +
          (supplier.priceBookCode
            ? `its price book (${supplier.priceBookCode}) doesn't sell it`
            : "no price book is linked to it") +
          ": set it on Setup › Board prices, or enter the price per MSF.",
        supplierCode: supplier.supplierCode,
      }),
    );
  }

  // The supplier's order minimum (other lines to the same supplier count towards it).
  const otherMsf = Math.max(0, input.otherMsf ?? 0);
  if (supplier && supplier.minMsf > 0 && msf + otherMsf < supplier.minMsf - EPS) {
    const atMin = sheetsFor((supplier.minMsf - otherMsf) * 1000, sheetFt2);
    const minPrice = bandPrice(supplier.bands, atMin * sheetFt2) ?? price;
    const minValue = minPrice === null ? null : boardLineValue(atMin, sheetFt2, minPrice);
    const premium = supplier.smallOrderPremium;
    const order =
      otherMsf > 0
        ? `This order (${msfText(msf + otherMsf)} with the other lines to ${supplier.supplierName})`
        : `${msfText(msf)}`;
    const premiumText =
      premium === null
        ? "expect a small-order premium"
        : `pay the ${own(premium)} small-order premium`;
    hints.push(
      hint({
        kind: "below_minimum",
        message:
          `${order} is under ${supplier.supplierName}'s ${msfText(supplier.minMsf)} minimum: ` +
          `${count(atMin)} ${plural(atMin, "sheet")} reach it${minValue === null ? "" : ` (${own(minValue)})`}, ` +
          `or order ${count(sheets)} and ${premiumText}.`,
        quantity: atMin,
        supplierCode: supplier.supplierCode,
        saving:
          minValue === null || value === null
            ? null
            : inCad(round2(value + (premium ?? 0) - minValue)),
      }),
    );
  }

  // A few more sheets reaching a cheaper price break.
  if (supplier && value !== null && input.pricePerMsf == null) {
    let best: { extra: number; saving: number; band: BoardPriceBand } | null = null;
    for (const band of supplier.bands) {
      if (band.fromFt2 <= ft2 + EPS) continue;
      const extra = sheetsFor(band.fromFt2 - ft2, sheetFt2);
      const newValue = boardLineValue(sheets + extra, sheetFt2, band.pricePerMsf);
      const saving = round2(value - newValue);
      if (saving > 0.005 && (best === null || saving > best.saving)) best = { extra, saving, band };
    }
    if (best) {
      hints.push(
        hint({
          kind: "price_break",
          message:
            `+${count(best.extra)} ${plural(best.extra, "sheet")} (${count(sheets + best.extra)}) reaches the next price break ` +
            `(${own(best.band.pricePerMsf)}/MSF from ${count(best.band.fromFt2)} ft²) and saves ${own(best.saving)}.`,
          quantity: sheets + best.extra,
          supplierCode: supplier.supplierCode,
          saving: inCad(best.saving),
        }),
      );
    }
  }

  // A cheaper supplier for the same sheets, small-order premiums in.
  {
    // What the line costs here: its premium is what it adds to the order's (less than nothing
    // when it brings the other lines up to the minimum).
    const ownCost =
      supplier && value !== null
        ? inCad(value + premiumOn(supplier, msf + otherMsf) - premiumOn(supplier, otherMsf))
        : valueCad;
    let cheapest: { terms: BoardSupplierTerms; price: number; value: number; cost: number } | null =
      null;
    for (const terms of input.suppliers) {
      if (terms.supplierCode === supplier?.supplierCode) continue;
      const p = bandPrice(terms.bands, ft2);
      const toCad = boardRateToCad(terms);
      if (p === null || toCad === null) continue;
      const v = boardLineValue(sheets, sheetFt2, p);
      const cost = round2((v + premiumOn(terms, msf)) * toCad);
      if (cheapest === null || cost < cheapest.cost) {
        cheapest = { terms, price: p, value: v, cost };
      }
    }
    if (cheapest && (value === null || (ownCost !== null && cheapest.cost < ownCost - 0.005))) {
      const { terms, price: p, value: v, cost } = cheapest;
      const theirs = (amount: number) => moneyText(amount, terms);
      const premium = premiumOn(terms, msf);
      const at =
        `${theirs(p)}/MSF (${theirs(v)}` +
        `${premium > 0 ? ` and a ${theirs(premium)} small-order premium` : ""})`;
      const saving = value === null || ownCost === null ? null : round2(ownCost - cost);
      // Named when either price is not in Canadian dollars.
      const cad = [terms, supplier].some((t) => (t?.currencyCode ?? "CAD") !== "CAD") ? " CAD" : "";
      hints.push(
        hint({
          kind: "cheaper_supplier",
          message:
            saving === null
              ? `${terms.supplierName} sells this grade at ${at}.`
              : `${terms.supplierName} is ${moneyText(saving)}${cad} cheaper at ${at}.`,
          supplierCode: terms.supplierCode,
          saving,
        }),
      );
    }
  }

  // A stock sheet on hand that works out cheaper, waste included.
  if (valueCad !== null && input.jobQuantity > 0 && input.blankW > 0 && input.blankL > 0) {
    let best: {
      sheet: BoardStockSheet;
      up: number;
      trimPct: number;
      needed: number;
      cost: number;
    } | null = null;
    for (const sheet of input.stockSheets) {
      if (!(sheet.unitCost > 0)) continue;
      const fit = stockSheetFit(
        sheet.sheetW,
        sheet.sheetL,
        [{ w: input.blankW, l: input.blankL }],
        input.rotate,
      );
      const sets = partitionsOnSheet(input.partition, sheet.sheetW, sheet.sheetL);
      const up = sets ? sets.up : (fit.up ?? 0);
      if (!(up > 0)) continue;
      const needed = Math.ceil(input.jobQuantity / up - EPS);
      if (needed > sheet.onHand + EPS) continue;
      const cost = round2(needed * sheet.unitCost);
      if (cost < valueCad - 0.005 && (best === null || cost < best.cost)) {
        best = { sheet, up, trimPct: sets ? 100 - sets.usedPct : fit.trimPct, needed, cost };
      }
    }
    if (best) {
      const s = best.sheet;
      hints.push(
        hint({
          kind: "stock_sheet",
          message:
            `Stock sheet ${inchesText(s.sheetW)} x ${inchesText(s.sheetL)} gives ${best.up} up at ` +
            `${Math.round(best.trimPct)}% waste: ${count(best.needed)} of the ${count(s.onHand)} free sheets ` +
            `cost ${moneyText(best.cost)}, ${moneyText(valueCad - best.cost)} less than ordering.`,
          partId: s.partId,
          saving: round2(valueCad - best.cost),
        }),
      );
    }
  }

  if (supplier && supplier.tolerancePct > 0) {
    const low = Math.floor(sheets * (1 - supplier.tolerancePct / 100) + EPS);
    const high = Math.ceil(sheets * (1 + supplier.tolerancePct / 100) - EPS);
    hints.push(
      hint({
        kind: "tolerance",
        message: `${supplier.supplierName} may ship ±${round2(supplier.tolerancePct)}%: ${count(low)} to ${count(high)} sheets.`,
        supplierCode: supplier.supplierCode,
      }),
    );
  }
  return hints;
};
