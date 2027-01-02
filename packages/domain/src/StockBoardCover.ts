import * as Schema from "effect/Schema";
import { type BoardPriceBand, bandPrice, boardLineValue, moneyText } from "./BoardOrder.ts";

/**
 * Re-ordering stock sheets from usage: weeks of cover, what to order for the supplier's lead time
 * plus a target number of weeks, and where that lands in the supplier's price breaks (those of
 * `BoardOrder.ts`). Pure functions, so the Board stock re-order panel, a board PO's line form and
 * the Claude connector all say the same thing.
 */

/** On top of the lead time, when neither the size nor supplier says. */
export const DEFAULT_COVER_WEEKS = 4;
/** An order past it is flagged, when neither the size nor supplier says. */
export const DEFAULT_MAX_COVER_WEEKS = 8;
/** Cover and suggestions are worked out from usage over this window. */
export const USAGE_BASIS_WEEKS = 13;

const EPS = 1e-9;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** From the sheets issued in the window and the history there is. */
export const sheetsPerWeek = (sheets: number, windowWeeks: number, historyWeeks: number) =>
  r2(Math.max(0, sheets) / Math.max(1, Math.min(windowWeeks, historyWeeks)));

/** Null when nothing is used. */
export const weeksOfCover = (sheets: number, weeklySheets: number): number | null =>
  weeklySheets > 0 ? r1(Math.max(0, sheets) / weeklySheets) : null;

/** To a whole bundle or pallet of `multiple` sheets. */
export const roundUpToMultiple = (sheets: number, multiple: number | null) => {
  const whole = Math.max(0, Math.ceil(sheets - EPS));
  return multiple && multiple > 1 ? Math.ceil(whole / multiple - EPS) * multiple : whole;
};

/** The size's own and its supplier's put together. */
export interface CoverSettings {
  readonly leadDays: number;
  readonly coverWeeks: number;
  readonly maxCoverWeeks: number;
}

/**
 * The size's own weeks win, then the supplier's, then the defaults. The lead time is the
 * supplier's, else the company's purchase lead time.
 */
export const coverSettings = (
  size: Pick<StockOrderLineInput, "ownCoverWeeks" | "ownMaxCoverWeeks">,
  supplier: Pick<StockOrderSupplierTerms, "leadDays" | "coverWeeks" | "maxCoverWeeks"> | undefined,
  companyLeadDays: number,
): CoverSettings => ({
  leadDays: supplier?.leadDays ?? companyLeadDays,
  coverWeeks: size.ownCoverWeeks ?? supplier?.coverWeeks ?? DEFAULT_COVER_WEEKS,
  maxCoverWeeks: size.ownMaxCoverWeeks ?? supplier?.maxCoverWeeks ?? DEFAULT_MAX_COVER_WEEKS,
});

/**
 * To cover the lead time plus the target weeks, rounded up to a bundle; 0 when what is available
 * already does, null with no usage.
 */
export const suggestedOrderSheets = (input: {
  readonly weeklySheets: number;
  readonly available: number;
  readonly settings: CoverSettings;
  readonly orderMultiple: number | null;
}): number | null => {
  const { weeklySheets, available, settings } = input;
  if (!(weeklySheets > 0)) return null;
  const need = weeklySheets * (settings.leadDays / 7 + settings.coverWeeks) - available;
  return need > EPS ? roundUpToMultiple(need, input.orderMultiple) : 0;
};

/**
 * The minimum covers the lead time plus a week, the re-order level the lead time plus the target
 * weeks: re-ordering tops a size up to the higher of the two. Null with no usage.
 */
export const suggestedLevels = (
  weeklySheets: number,
  settings: CoverSettings,
): { readonly minStock: number; readonly reorderLevel: number } | null =>
  weeklySheets > 0
    ? {
        minStock: Math.ceil(weeklySheets * (settings.leadDays / 7 + 1) - EPS),
        reorderLevel: Math.ceil(
          weeklySheets * (settings.leadDays / 7 + Math.max(1, settings.coverWeeks)) - EPS,
        ),
      }
    : null;

/** The price break `ft2` falls in, and the next cheaper one above it. */
export const boardTier = (
  bands: ReadonlyArray<BoardPriceBand>,
  ft2: number,
): {
  readonly index: number;
  readonly count: number;
  readonly band: BoardPriceBand;
  readonly next: BoardPriceBand | null;
} | null => {
  const sorted = [...bands].sort((a, b) => a.fromFt2 - b.fromFt2);
  if (sorted.length === 0) return null;
  let index = 0;
  sorted.forEach((band, i) => {
    if (band.fromFt2 <= ft2 + EPS) index = i;
  });
  const band = sorted[index]!;
  const next =
    sorted.find((b) => b.fromFt2 > ft2 + EPS && b.pricePerMsf < band.pricePerMsf - EPS) ?? null;
  return { index: index + 1, count: sorted.length, band, next };
};

/** A quantity to choose from. */
export const StockBoardOrderOption = Schema.Struct({
  /** `suggested`: from usage; `reorder_level`: back up to the minimum or re-order level. */
  kind: Schema.Literals(["suggested", "next_break", "reorder_level"]),
  sheets: Schema.Int,
  msf: Schema.Number,
  /** Once it arrives, with what is available; null with no usage. */
  weeksOfCover: Schema.NullOr(Schema.Number),
  /** Past the size's maximum weeks of cover. */
  overMax: Schema.Boolean,
  text: Schema.String,
});
export type StockBoardOrderOption = typeof StockBoardOrderOption.Type;

/** Money is null for staff without `costs.view`. */
export const StockBoardOrderReviewLine = Schema.Struct({
  partId: Schema.Int,
  supplierCode: Schema.String,
  sheets: Schema.Number,
  msf: Schema.Number,
  /** Typed, else the supplier's break; null = none. */
  pricePerMsf: Schema.NullOr(Schema.Number),
  value: Schema.NullOr(Schema.Number),
  /** That the line lands in, or the whole order (`breaksPerOrder`). */
  tier: Schema.NullOr(
    Schema.Struct({
      /** 1-based, of `count`. */
      index: Schema.Int,
      count: Schema.Int,
      fromMsf: Schema.Number,
      pricePerMsf: Schema.NullOr(Schema.Number),
    }),
  ),
  /** The next cheaper one, unless a typed price overrides the supplier's. */
  nextBreak: Schema.NullOr(
    Schema.Struct({
      /** Sheets on this line that reach it, and how many more that is. */
      sheets: Schema.Int,
      extraSheets: Schema.Int,
      /** On the line, or the order. */
      extraMsf: Schema.Number,
      fromMsf: Schema.Number,
      pricePerMsf: Schema.NullOr(Schema.Number),
      savingPerMsf: Schema.NullOr(Schema.Number),
      /** On the MSF already being ordered. */
      savingOnOrder: Schema.NullOr(Schema.Number),
      weeksOfCover: Schema.NullOr(Schema.Number),
    }),
  ),
  leadDays: Schema.Int,
  coverWeeks: Schema.Number,
  maxCoverWeeks: Schema.Number,
  /** Over the last 13 weeks, or the history there is. */
  weeklySheets: Schema.Number,
  /** Of what is available now, and once this order arrives; null with no usage. */
  weeksOfCoverNow: Schema.NullOr(Schema.Number),
  weeksOfCoverAfter: Schema.NullOr(Schema.Number),
  overMaxCover: Schema.Boolean,
  options: Schema.Array(StockBoardOrderOption),
  /** Most useful first. */
  notes: Schema.Array(Schema.String),
});
export type StockBoardOrderReviewLine = typeof StockBoardOrderReviewLine.Type;

export const StockBoardOrderReviewPo = Schema.Struct({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  lines: Schema.Int,
  /** Any already on the PO included. */
  msf: Schema.Number,
  value: Schema.NullOr(Schema.Number),
  /** Of the supplier's prices, and `value`. */
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of it; null without a rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The price breaks count the whole order's area, not each line's. */
  breaksPerOrder: Schema.Boolean,
  minMsf: Schema.Number,
  /** 0 when it is met. */
  shortOfMinimumMsf: Schema.Number,
  /** Paid under the minimum; null = none or not known. */
  smallOrderPremium: Schema.NullOr(Schema.Number),
  notes: Schema.Array(Schema.String),
});
export type StockBoardOrderReviewPo = typeof StockBoardOrderReviewPo.Type;

export const StockBoardOrderReview = Schema.Struct({
  lines: Schema.Array(StockBoardOrderReviewLine),
  orders: Schema.Array(StockBoardOrderReviewPo),
});
export type StockBoardOrderReview = typeof StockBoardOrderReview.Type;

export interface StockOrderSupplierTerms {
  readonly supplierCode: string;
  readonly supplierName: string;
  /** Of its prices and premium; Canadian dollars when absent. */
  readonly currencyCode?: string;
  /** Canadian dollars per one unit of it; null or absent without a rate. */
  readonly exchangeRate?: number | null;
  readonly minMsf: number;
  readonly smallOrderPremium: number | null;
  readonly breaksPerOrder: boolean;
  readonly leadDays: number | null;
  readonly coverWeeks: number | null;
  readonly maxCoverWeeks: number | null;
}

export interface StockOrderLineInput {
  readonly partId: number;
  readonly supplierCode: string;
  readonly sheets: number;
  readonly sheetFt2: number;
  /** Typed over the supplier's; undefined/null = the supplier's. */
  readonly pricePerMsf?: number | null;
  /** For the size's grade; empty when it has none. */
  readonly bands: ReadonlyArray<BoardPriceBand>;
  /** For the grade, used when the supplier has no price on file. */
  readonly lastPaid?: { readonly pricePerMsf: number; readonly poNo: number } | null;
  /** On hand less held for jobs, plus on order. */
  readonly available: number;
  readonly weeklySheets: number;
  /** Back to the minimum or re-order level (0 when not due). */
  readonly reorderSheets: number;
  readonly ownCoverWeeks: number | null;
  readonly ownMaxCoverWeeks: number | null;
  readonly orderMultiple: number | null;
}

export interface StockOrderReviewInput {
  readonly lines: ReadonlyArray<StockOrderLineInput>;
  readonly suppliers: ReadonlyArray<StockOrderSupplierTerms>;
  /** ft² already on the PO from lines not being reviewed, by supplier. */
  readonly otherFt2?: Readonly<Record<string, number>>;
  readonly companyLeadDays: number;
  /** As the user has `costs.view`. */
  readonly showMoney: boolean;
}

const count = (v: number) => Math.round(v).toLocaleString("en-CA");
const msfText = (v: number) => `${r3(v).toLocaleString("en-CA", { maximumFractionDigits: 3 })} MSF`;
const sheetsText = (n: number) => `${count(n)} ${n === 1 ? "sheet" : "sheets"}`;
const weeksText = (w: number) => `${r1(w).toLocaleString("en-CA")} ${w === 1 ? "week" : "weeks"}`;
const coverText = (w: number | null) =>
  w === null ? "" : `, ${r1(w).toLocaleString("en-CA")} ${w === 1 ? "week's" : "weeks'"} cover`;

/** Each size's price breaks, cover and options, and each supplier's PO against its minimum. */
export const reviewStockBoardOrder = (input: StockOrderReviewInput): StockBoardOrderReview => {
  const show = input.showMoney;
  const terms = new Map(input.suppliers.map((s) => [s.supplierCode, s]));
  const other = input.otherFt2 ?? {};
  const poFt2 = new Map<string, number>();
  for (const line of input.lines) {
    const ft2 = Math.max(0, line.sheets) * line.sheetFt2;
    poFt2.set(line.supplierCode, (poFt2.get(line.supplierCode) ?? 0) + ft2);
  }
  for (const [code, ft2] of Object.entries(other)) {
    poFt2.set(code, (poFt2.get(code) ?? 0) + Math.max(0, ft2));
  }
  /** The whole order's, or the line's. */
  const basisFt2 = (line: StockOrderLineInput, sheets: number, extraOrderFt2 = 0) =>
    terms.get(line.supplierCode)?.breaksPerOrder
      ? (poFt2.get(line.supplierCode) ?? 0) + extraOrderFt2
      : sheets * line.sheetFt2;
  const priceOf = (line: StockOrderLineInput, ft2: number) =>
    line.pricePerMsf ?? bandPrice(line.bands, ft2) ?? line.lastPaid?.pricePerMsf ?? null;

  const lines = input.lines.map((line): StockBoardOrderReviewLine => {
    const supplier = terms.get(line.supplierCode);
    const settings = coverSettings(line, supplier ?? undefined, input.companyLeadDays);
    const sheets = Math.max(0, line.sheets);
    const msf = (sheets * line.sheetFt2) / 1000;
    const basis = basisFt2(line, sheets);
    const price = priceOf(line, basis);
    const value = price === null ? null : boardLineValue(sheets, line.sheetFt2, price);
    const cover = (s: number) => weeksOfCover(line.available + s, line.weeklySheets);
    const over = (w: number | null) => w !== null && w > settings.maxCoverWeeks + EPS;
    const notes: Array<string> = [];

    const tier = boardTier(line.bands, basis);
    let nextBreak: StockBoardOrderReviewLine["nextBreak"] = null;
    if (tier?.next && line.pricePerMsf == null && sheets > 0 && line.sheetFt2 > 0) {
      const next = tier.next;
      const extraFt2 = next.fromFt2 - basis;
      const extraSheets = roundUpToMultiple(extraFt2 / line.sheetFt2, line.orderMultiple);
      const atSheets = sheets + extraSheets;
      // This line's saving, or that of every line to the supplier whose break moves too when breaks
      // count the whole order.
      const after = basis + extraSheets * line.sheetFt2;
      const repriced = supplier?.breaksPerOrder
        ? input.lines.filter((l) => l.supplierCode === line.supplierCode && l.pricePerMsf == null)
        : [line];
      let saving = 0;
      for (const l of repriced) {
        const lBasis = supplier?.breaksPerOrder ? basis : Math.max(0, l.sheets) * l.sheetFt2;
        const now = bandPrice(l.bands, lBasis);
        const then = bandPrice(l.bands, after);
        if (now !== null && then !== null) {
          saving += ((Math.max(0, l.sheets) * l.sheetFt2) / 1000) * (now - then);
        }
      }
      const savingPerMsf = (price ?? next.pricePerMsf) - next.pricePerMsf;
      const weeks = cover(atSheets);
      nextBreak = {
        sheets: atSheets,
        extraSheets,
        extraMsf: r3(extraFt2 / 1000),
        fromMsf: r3(next.fromFt2 / 1000),
        pricePerMsf: show ? next.pricePerMsf : null,
        savingPerMsf: show ? r2(savingPerMsf) : null,
        savingOnOrder: show ? r2(saving) : null,
        weeksOfCover: weeks,
      };
      const whose = supplier?.breaksPerOrder ? " on the order" : "";
      notes.push(
        `${msfText(extraFt2 / 1000)} more${whose} (+${sheetsText(extraSheets)}, ${count(atSheets)} in all) reaches the next price break` +
          (show
            ? `: saves ${moneyText(savingPerMsf, supplier ?? undefined)} / MSF (${moneyText(saving, supplier ?? undefined)} on this order)`
            : ` at ${msfText(next.fromFt2 / 1000)}`) +
          (over(weeks)
            ? `, but takes it past ${weeksText(settings.maxCoverWeeks)} of cover.`
            : "."),
      );
    }

    const weeksNow = cover(0);
    const weeksAfter = cover(sheets);
    const overMaxCover = sheets > 0 && over(weeksAfter);
    if (line.weeklySheets > 0) {
      if (overMaxCover) {
        notes.unshift(
          `${sheetsText(sheets)} takes this size to ${weeksText(weeksAfter!)} of cover, past its ${weeksText(settings.maxCoverWeeks)} maximum.`,
        );
      }
    } else {
      notes.push("No board of this size issued to jobs in the last 52 weeks: no usage to go by.");
    }
    if (supplier && line.bands.length === 0) {
      const { lastPaid } = line;
      notes.unshift(
        `${supplier.supplierName} has no price on file for this grade` +
          (lastPaid && line.pricePerMsf == null
            ? `, so the last price paid is used${show ? `: ${moneyText(lastPaid.pricePerMsf, supplier)} / MSF` : ""}, on PO ${lastPaid.poNo}. Type another to change it.`
            : ": type the price per MSF, or link its price book on Setup › Board prices."),
      );
    }

    const options: Array<StockBoardOrderOption> = [];
    const option = (kind: StockBoardOrderOption["kind"], s: number, label: string) => {
      const weeks = cover(s);
      const m = (s * line.sheetFt2) / 1000;
      options.push({
        kind,
        sheets: s,
        msf: r3(m),
        weeksOfCover: weeks,
        overMax: over(weeks),
        text: `${label} ${count(s)} ${s === 1 ? "sheet" : "sheets"} (${msfText(m)}${coverText(weeks)})`,
      });
    };
    const suggested = suggestedOrderSheets({
      weeklySheets: line.weeklySheets,
      available: line.available,
      settings,
      orderMultiple: line.orderMultiple,
    });
    if (suggested !== null && suggested > 0) option("suggested", suggested, "Suggested");
    if (nextBreak) {
      option("next_break", nextBreak.sheets, `Next break at ${msfText(nextBreak.fromMsf)} =`);
    }
    if (line.reorderSheets > 0) option("reorder_level", line.reorderSheets, "Re-order level");
    if (suggested === 0) {
      notes.push(
        `Available stock already covers the ${weeksText(settings.leadDays / 7)} lead time and ${weeksText(settings.coverWeeks)} target.`,
      );
    }

    return {
      partId: line.partId,
      supplierCode: line.supplierCode,
      sheets,
      msf: r3(msf),
      pricePerMsf: show ? price : null,
      value: show ? value : null,
      tier: tier
        ? {
            index: tier.index,
            count: tier.count,
            fromMsf: r3(tier.band.fromFt2 / 1000),
            pricePerMsf: show ? tier.band.pricePerMsf : null,
          }
        : null,
      nextBreak,
      leadDays: settings.leadDays,
      coverWeeks: settings.coverWeeks,
      maxCoverWeeks: settings.maxCoverWeeks,
      weeklySheets: line.weeklySheets,
      weeksOfCoverNow: weeksNow,
      weeksOfCoverAfter: weeksAfter,
      overMaxCover,
      options,
      notes,
    };
  });

  const orders = [...poFt2.keys()].flatMap((code): Array<StockBoardOrderReviewPo> => {
    const supplier = terms.get(code);
    const own = lines.filter((l) => l.supplierCode === code);
    if (!supplier || own.length === 0) return [];
    const msf = (poFt2.get(code) ?? 0) / 1000;
    const values = own.map((l) => l.value);
    const value =
      show && values.every((v) => v !== null) ? r2(values.reduce((a, v) => a + v!, 0)) : null;
    const short = supplier.minMsf > 0 && msf < supplier.minMsf - EPS ? supplier.minMsf - msf : 0;
    const notes: Array<string> = [];
    if (short > 0) {
      const premium = supplier.smallOrderPremium;
      notes.push(
        `${msfText(msf)} is under ${supplier.supplierName}'s ${msfText(supplier.minMsf)} minimum: ` +
          `${msfText(short)} more reaches it` +
          (premium === null
            ? ", or expect a small-order premium."
            : show
              ? `, or pay the ${moneyText(premium, supplier)} set-up / small-order premium.`
              : ", or pay the set-up / small-order premium."),
      );
    }
    if (supplier.breaksPerOrder) {
      notes.push(`${supplier.supplierName}'s price breaks count the whole order's area.`);
    }
    return [
      {
        supplierCode: code,
        supplierName: supplier.supplierName,
        lines: own.length,
        msf: r3(msf),
        value,
        currencyCode: supplier.currencyCode ?? "CAD",
        exchangeRate: supplier.exchangeRate ?? null,
        breaksPerOrder: supplier.breaksPerOrder,
        minMsf: supplier.minMsf,
        shortOfMinimumMsf: r3(short),
        smallOrderPremium: short > 0 && show ? supplier.smallOrderPremium : null,
        notes,
      },
    ];
  });
  return { lines, orders };
};
