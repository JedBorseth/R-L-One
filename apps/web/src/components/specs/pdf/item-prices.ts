import {
  awaitsAiReview,
  boardName,
  type Customer,
  type IsoDate,
  itemNumber,
  orderedVersion,
  QuoteBreak,
  QuoteCopy,
  type QuotingSettingsValue,
  type SpecDetail,
  type SpecSummary,
} from "@rl-one/domain";
import { itemColoursText, r2 } from "@rl-one/domain/quoting";
import type { PdfDocItem, PdfItemPrices } from "@/components/quotes/pdf/quote-pdf-data";
import { closureLabel } from "@/components/specs/spec-detail";
import { addDays, date } from "@/lib/format";
import { inchText } from "@/lib/units";

/**
 * An item's approved prices as the customer's quotation prints them (docs/quoting.md, "Printing an
 * item's prices"): the item is put in the shape of a quote, and quote-pdf-data.ts does the rest, so
 * there is one paper. Nothing of a cost or a margin is read here. Pure: no hooks, no RPC.
 */

/** A $0 price is no price: an order is never priced at one. */
const priced = (v: number | null | undefined): number | null => (v != null && v > 0 ? v : null);

const breakAt = (seq: number, quantity: number, unitPrice: number | null) =>
  new QuoteBreak({
    seq,
    quantity,
    unitCost: null,
    calcUnitPrice: null,
    unitPrice,
    priceOverride: false,
    total: unitPrice === null ? null : r2(unitPrice * quantity),
    marginPct: null,
    labourHours: 0,
    deliveredUnitPrice: null,
  });

interface BreakPrice {
  readonly seq: number;
  readonly quantity: number;
  /** CAD per piece; null where the customer's US$ price list sets the price. */
  readonly cad: number | null;
  /** US$ per piece as an order is priced; null for another customer. */
  readonly usd: number | null;
}

const columnsOf = (prices: ReadonlyArray<BreakPrice>) => ({
  breaks: prices.map((p) => breakAt(p.seq, p.quantity, p.cad)),
  usdEach: new Map(prices.flatMap((p) => (p.usd === null ? [] : [[p.quantity, p.usd] as const]))),
});

/** What each break sells at today, and the approved prices that start on a later date. */
export const approvedPrices = (spec: Pick<SpecDetail, "qtyBreaks" | "usdPrices">) => {
  const now: Array<BreakPrice> = [];
  const later = new Map<string, Array<BreakPrice>>();
  for (const b of spec.qtyBreaks) {
    const usd = spec.usdPrices?.breaks.find((u) => u.seq === b.seq);
    const listed = usd?.from === "priceList";
    const raise = b.beforeIncrease;
    const at = { seq: b.seq, quantity: b.quantity };
    const today = {
      ...at,
      cad: listed ? null : priced(raise ? raise.priceEach : b.priceEach),
      usd: priced(usd?.priceEach),
    };
    if (today.cad !== null || today.usd !== null) now.push(today);
    const from = usd?.toCome?.from ?? (listed ? undefined : raise?.until);
    const next = {
      ...at,
      cad: listed || !raise ? null : priced(b.priceEach),
      usd: priced(usd?.toCome?.priceEach),
    };
    if (from !== undefined && (next.cad !== null || next.usd !== null)) {
      later.set(from, [...(later.get(from) ?? []), next]);
    }
  }
  return { now, later: [...later].sort(([a], [b]) => a.localeCompare(b)) };
};

/** Why an item's prices can't go to the customer; null when they can. */
export const itemPricesRefusal = (
  spec: Pick<
    SpecDetail,
    | "specNo"
    | "versionNo"
    | "versions"
    | "archived"
    | "aiConversion"
    | "currencyCode"
    | "qtyBreaks"
    | "usdPrices"
  >,
  customer: Pick<Customer, "houseAccount"> | null,
): string | null => {
  const item = `Item ${spec.specNo}`;
  if (customer?.houseAccount) {
    return `${item} is a stock item of our own: it has no customer to print prices for.`;
  }
  if (spec.archived) return `${item} is archived. Restore it to print its prices.`;
  if (awaitsAiReview(spec.aiConversion)) {
    return `${item} was converted by AI and nobody has checked it yet. Mark it checked first.`;
  }
  const version = orderedVersion(spec.versions);
  if (version === null) {
    return `${item} has no approved price yet. Approve it at its prices first.`;
  }
  // Another version's prices are not on hand; the print page loads them and asks again.
  if (version !== spec.versionNo) return null;
  if (approvedPrices(spec).now.length === 0) {
    return `Item ${itemNumber(spec.specNo, version)} is approved with no price. Set its price breaks first.`;
  }
  if (spec.currencyCode === "USD" && spec.usdPrices === null) {
    return "This customer pays in US dollars, and Setup has no US$ selling divisor to price the item at.";
  }
  return null;
};

/** The size, board and make of an item, as the lines under its title. */
const itemLines = (spec: SpecDetail, summary: SpecSummary | undefined): ReadonlyArray<string> => {
  const sizes = [spec.length16ths, spec.width16ths, spec.depth16ths].filter((s) => s > 0);
  // The list's row is the latest version's, whose board can be another than this one's.
  const board =
    summary?.versionNo === spec.versionNo ? boardName(summary.grade ?? "", summary.fluteCode) : "";
  return [
    sizes.length < 2
      ? ""
      : `${sizes.map(inchText).join(" × ")} in${spec.depth16ths > 0 ? " ID" : ""}`,
    board,
    spec.dieCut ? "Die cut" : "",
  ].filter((l) => l !== "");
};

const printedOf = (spec: SpecDetail): string =>
  spec.printed
    ? spec.colours.length > 0
      ? itemColoursText(spec.colours)
      : "Printed"
    : spec.boughtIn || spec.partitionPieces !== null
      ? ""
      : "PLAIN";

/**
 * `spec` (the version orders use) as the customer's copy prints it. `place` is its place among the
 * items printed together, from 1.
 */
export const itemPricesDoc = (
  spec: SpecDetail,
  {
    summary,
    settings,
    today,
    place = 1,
  }: {
    /** Its row in the items list, for its board. */
    readonly summary: SpecSummary | undefined;
    readonly settings: Pick<QuotingSettingsValue, "defaultValidDays" | "usdPalletPrice">;
    readonly today: IsoDate;
    readonly place?: number;
  },
): PdfDocItem => {
  const reference = itemNumber(spec.specNo, spec.versionNo);
  const { now, later } = approvedPrices(spec);
  const { breaks, usdEach } = columnsOf(now);
  const itemPrices: PdfItemPrices = {
    usdEach,
    usdPallet: spec.currencyCode === "USD" ? settings.usdPalletPrice : null,
    later: later.map(([from, prices]) => ({
      text: `Prices from ${date(from)}:`,
      ...columnsOf(prices),
    })),
  };
  return {
    itemPrices,
    oneTime: [],
    perPallet: spec.palletQty > 0 ? spec.palletQty : null,
    description: {
      title: reference,
      dims: null,
      dimsAre: null,
      lines: itemLines(spec, summary),
      boardLabel: null,
    },
    quote: {
      quoteNo: place,
      reference,
      quoteType: "custom",
      title: spec.description,
      description: "",
      customerCode: spec.customerCode,
      customerName: spec.customerName,
      quoteDate: today,
      validUntil: addDays(today, settings.defaultValidDays) as IsoDate,
      breaks,
      copy: new QuoteCopy({
        ourRef: "",
        yourRef: spec.customerRef,
        join: spec.closure === "none" ? "" : closureLabel[spec.closure],
        printed: printedOf(spec),
        priceUnit: spec.priceUnitCode === "THO" ? "per_m" : "each",
        shipToAddressId: spec.deliveryAddressId,
        hiddenQuantities: [],
        showDelivered: false,
        prices: "both",
        note: "",
        attention: "",
        specialInstructions: "",
        approvedBy: "",
        palletPrice: spec.palletPrice,
        palletSize: "",
      }),
      customerNotes: spec.externalNotes,
      fxUSDCAD: null,
      usdSell: spec.usdPrices?.rate ?? null,
      contactId: spec.contactId,
      author: null,
      status: "draft",
      ownTerms: null,
      sentTerms: null,
      ordering: spec.ordering,
      set: null,
    },
  };
};
