import {
  type CompanySettings,
  type Contact,
  type Customer,
  type DeliveryAddress,
  leadTimeText,
  openParts,
  palletsFor,
  palletTotal,
  partLetter,
  partPrices,
  type Quote,
  QuoteBreak,
  type QuotePriceUnit,
  type QuoteSet,
  type QuotingSettingsValue,
  setPrices,
} from "@rl-one/domain";
import {
  foreignTotal,
  foreignUnitPrice,
  isFreeTooling,
  oneTimePrintedLabel,
  otherUnitPrice,
  r2,
  ratesOfQuote,
  roundUnitPrice,
} from "@rl-one/domain/quoting";
import {
  addressParty,
  cadTotal,
  cadUnit,
  copyBreaks,
  customerParty,
  type DocItem,
  itemTitleLines,
  type Party,
  printedText,
  quoteTermsExtra,
  shipToAddress,
  type TextLine,
  termsForUsd,
  termsHeading,
  textParagraphs,
  usdTotal,
  usdUnit,
  withExtra,
} from "@/components/quotes/quote-copy";
import { companyAddressLines } from "@/lib/company-address";
import { date, formatInteger } from "@/lib/format";
import { countPallets } from "@/lib/pallet-charge";
import { freightWords } from "../freight-text";

/**
 * What the customer's copy of one or more quotes prints, worked out to the last word and number
 * from the helpers in quote-copy.ts, so the PDF (quote-pdf.tsx) only lays text out. Pure: no
 * hooks, no RPC, no `window`; whoever renders loads the customer, its delivery addresses and
 * contacts, and the rep first (use-quote-pdf.ts).
 */

/** The fields of a quote the copy reads; a full `Quote` fits. */
export type PdfQuote = Pick<
  Quote,
  | "quoteNo"
  | "reference"
  | "quoteType"
  | "title"
  | "description"
  | "customerCode"
  | "customerName"
  | "quoteDate"
  | "validUntil"
  | "breaks"
  | "copy"
  | "customerNotes"
  | "fxUSDCAD"
  | "usdSell"
  | "contactId"
  | "author"
  | "status"
  | "ownTerms"
  | "sentTerms"
  | "ordering"
  | "set"
>;

/** A quote with what its engine says about it: `describeQuote(quote, ctx)` (quote-copy.ts). */
export type PdfDocItem = Omit<DocItem, "quote"> & {
  readonly quote: PdfQuote;
  /** An item's approved prices (`components/specs/pdf/item-prices.ts`); left out for a quote. */
  readonly itemPrices?: PdfItemPrices | undefined;
};

/** What an item's prices need said that a quote's never do. */
export interface PdfItemPrices {
  /**
   * US dollars per piece at each quantity, as an order is priced: the customer's US$ price list
   * can come before the Canadian price. A quantity left out is its price over the selling rate.
   */
  readonly usdEach: ReadonlyMap<number, number>;
  /** US dollars per pallet, where that is not the Canadian price converted. */
  readonly usdPallet: number | null;
  /** Approved prices that start later, by date: printed under today's with that date. */
  readonly later: ReadonlyArray<{
    readonly text: string;
    readonly breaks: ReadonlyArray<QuoteBreak>;
    readonly usdEach: ReadonlyMap<number, number>;
  }>;
}

export interface QuotePdfInput {
  /** In document order; `describeQuote(quote, ctx)` of each. */
  readonly items: ReadonlyArray<PdfDocItem>;
  readonly settings: Pick<
    QuotingSettingsValue,
    "terms" | "closing" | "printValidUntil" | "printApprovalLine" | "usdSell" | "fxUSDCAD"
  >;
  /** Setup › Company; null prints the logo alone. */
  readonly company: CompanySettings | null;
  readonly customer: Customer | null;
  /** The customer's delivery addresses: the copy's ship-to, else the default one, prints. */
  readonly addresses: ReadonlyArray<DeliveryAddress>;
  /** The customer's contacts: the quote's contact is "Attn:" when the copy names nobody. */
  readonly contacts: ReadonlyArray<Pick<Contact, "id" | "forename" | "surname" | "email">>;
  /** The customer's rep (Setup › Codes): name, phone and email. */
  readonly rep: {
    readonly code: string;
    readonly description: string | null;
    readonly phone: string | null;
    readonly email: string | null;
  } | null;
  readonly showUsd: boolean;
  /** `contacts.view`: addresses, phone, email and attention print only with it. */
  readonly seesContacts: boolean;
}

export type PdfRow =
  | {
      readonly kind: "break";
      readonly quantity: string;
      readonly price: string;
      readonly delivered: string;
      readonly usd: string;
      readonly unit: string;
      readonly total: string;
      readonly totalUsd: string;
    }
  /** Spans from Quantity to the end: "Pallets included", "No prices on this quote yet." */
  | { readonly kind: "span"; readonly text: string; readonly muted: boolean }
  /** The freight beside the prices, when no delivered price prints: "Freight, not in the prices: $250.00 at 500". */
  | { readonly kind: "freight"; readonly text: string }
  | {
      readonly kind: "pallet";
      readonly label: string;
      readonly price: string;
      readonly usd: string;
    }
  | { readonly kind: "palletCounts"; readonly counts: ReadonlyArray<string> }
  | {
      readonly kind: "oneTime";
      readonly label: string;
      /** Null: `says` prints across the price columns instead. */
      readonly price: string | null;
      /** "To be confirmed", "No charge". */
      readonly says: string;
      readonly usd: string;
    };

export interface PdfItem {
  readonly key: number;
  /** Our ref, else the quote number (in the monospace). */
  readonly ourRef: { readonly text: string; readonly mono: boolean };
  readonly yourRef: string;
  /** "1." when the document carries more than one quote. */
  readonly index: string | null;
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  readonly customerNotes: string;
  readonly join: string;
  readonly printed: string;
  readonly rows: ReadonlyArray<PdfRow>;
}

export interface QuotePdfData {
  /** The PDF's title (what a viewer shows and a download is named). */
  readonly title: string;
  /** The quote numbers, for the page footer of a quote that runs over a page. */
  readonly reference: string;
  /** What the reference is the number of, on the page footer. */
  readonly of: "Quote" | "Item";
  readonly company: {
    readonly name: string;
    readonly lines: ReadonlyArray<string>;
  } | null;
  readonly billTo:
    | { readonly kind: "none"; readonly text: string }
    | { readonly kind: "party"; readonly attention: string | null; readonly party: Party };
  readonly shipTo: Party | null;
  readonly account: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly mono?: "regular" | "medium";
  }>;
  readonly rep: { readonly name: string; readonly lines: ReadonlyArray<string> } | null;
  /** Who prepared the quote; null when nobody is on file, or they are the rep above. */
  readonly preparedBy: { readonly name: string; readonly lines: ReadonlyArray<string> } | null;
  readonly note: string;
  /** `usdTotals`: the account pays in US$, so the totals are what it will be billed. */
  readonly columns: {
    readonly delivered: boolean;
    readonly usd: boolean;
    readonly usdTotals: boolean;
  };
  readonly items: ReadonlyArray<PdfItem>;
  readonly approval: { readonly name: string } | null;
  readonly special: string;
  readonly closing: ReadonlyArray<ReadonlyArray<TextLine>>;
  readonly termsHeading: string | null;
  readonly terms: ReadonlyArray<ReadonlyArray<TextLine>>;
}

const UNIT_WORDS: Readonly<Record<QuotePriceUnit, string>> = {
  each: "each",
  per_m: "per M",
  per_set: "per set",
};

/** The CAD per US$ a quote sells at, for its US$ prices; never 0. */
export const usdSellOf = (q: PdfQuote, settings: QuotePdfInput["settings"]): number => {
  const d = ratesOfQuote(q, settings as QuotingSettingsValue).usdSell;
  return d > 0 ? d : 1;
};

/**
 * An item's price as it is charged: an item can be priced past the 3 decimals of a quote, and the
 * customer's paper must not round what the order bills.
 */
const exactPrice = (v: number | null, perM: boolean, sign: string) =>
  v === null
    ? "—"
    : `${sign}${(perM ? v * 1000 : v).toLocaleString("en-CA", {
        minimumFractionDigits: perM ? 2 : 3,
        maximumFractionDigits: 5,
      })}`;

/** One quote's price rows; the quote text (../quote-text.ts) says the same ones. */
export const itemRows = (
  item: PdfDocItem,
  showDelivered: boolean,
  showUsd: boolean,
  usdSell: number,
): ReadonlyArray<PdfRow> => {
  const { quote: q, oneTime, perPallet, itemPrices } = item;
  const breaks = copyBreaks(q);
  const perM = q.copy.priceUnit === "per_m";
  const unitWord = UNIT_WORDS[q.copy.priceUnit];
  const delivered = showDelivered && q.copy.showDelivered;
  const palletPrice = breaks.length === 0 ? null : q.copy.palletPrice;
  const palletSize = q.copy.palletSize.trim();
  const cadPrice = (v: number | null) =>
    itemPrices
      ? exactPrice(v, perM, "$")
      : perM
        ? cadTotal(v === null ? null : v * 1000)
        : cadUnit(v);
  const usdPrice = (v: number | null) =>
    itemPrices
      ? exactPrice(v, perM, "US$")
      : perM
        ? usdTotal(v === null ? null : v * 1000)
        : usdUnit(v);
  const rows: Array<PdfRow> = [];
  if (breaks.length === 0 && oneTime.length === 0) {
    rows.push({ kind: "span", text: "No prices on this quote yet.", muted: true });
  }
  const breakRow = (
    b: Pick<QuoteBreak, "quantity" | "unitPrice" | "deliveredUnitPrice" | "total" | "atMinimum">,
    /** Left out: the Canadian price over the selling rate. */
    usdEach?: number,
  ): PdfRow => {
    const sold = b.unitPrice === null ? null : { ...b, unitPrice: b.unitPrice };
    return {
      kind: "break",
      quantity: formatInteger(b.quantity),
      price: cadPrice(b.unitPrice),
      delivered: delivered && b.deliveredUnitPrice !== null ? cadPrice(b.deliveredUnitPrice) : "",
      // The order is billed at this price, and comes to this total.
      usd: showUsd ? usdPrice(usdEach ?? (sold && foreignUnitPrice(sold, usdSell))) : "",
      unit: unitWord,
      total: cadTotal(b.total),
      totalUsd: !showUsd
        ? ""
        : usdEach !== undefined
          ? usdTotal(r2(usdEach * b.quantity))
          : sold
            ? usdTotal(foreignTotal(sold, usdSell))
            : "",
    };
  };
  const other = item.otherPrice;
  if (other && breaks.length > 0) rows.push({ kind: "span", text: other.ownLabel, muted: false });
  for (const b of breaks) rows.push(breakRow(b, itemPrices?.usdEach.get(b.quantity)));
  if (other && breaks.length > 0) {
    rows.push({ kind: "span", text: other.label, muted: false });
    for (const b of breaks) {
      const price = b.unitPrice === null ? null : otherUnitPrice(other, b.quantity, b.unitPrice);
      if (price === null) continue;
      rows.push(
        breakRow({
          quantity: b.quantity,
          unitPrice: price,
          deliveredUnitPrice:
            b.deliveredUnitPrice === null
              ? null
              : otherUnitPrice(other, b.quantity, b.deliveredUnitPrice),
          total: r2(price * b.quantity),
        }),
      );
    }
  }
  for (const { text, breaks: raised, usdEach } of itemPrices?.later ?? []) {
    rows.push({ kind: "span", text, muted: false });
    for (const b of raised) rows.push(breakRow(b, usdEach.get(b.quantity)));
  }
  const freight = delivered
    ? []
    : (item.freight ?? []).filter((f) =>
        breaks.some((b) => Math.abs(b.quantity - f.quantity) < 0.005),
      );
  if (freight.length > 0) {
    const words = freightWords(
      freight,
      (total) => `${cadTotal(total)}${showUsd ? ` CAD (${usdTotal(r2(total / usdSell))})` : ""}`,
    );
    rows.push({ kind: "freight", text: `Freight, not in the prices: ${words}` });
  }
  if (palletPrice === 0) rows.push({ kind: "span", text: "Pallets included", muted: false });
  if (palletPrice !== null && palletPrice > 0) {
    const usdPallet = itemPrices?.usdPallet ?? palletPrice / usdSell;
    rows.push({
      kind: "pallet",
      label: palletSize !== "" ? `${palletSize} pallets` : "Pallets",
      price: cadTotal(palletPrice),
      usd: showUsd ? usdTotal(usdPallet) : "",
    });
    const counts = breaks.flatMap((b) => {
      const count = palletsFor(b.quantity, perPallet);
      return count === null
        ? []
        : [
            `${formatInteger(b.quantity)}: ${countPallets(count)}, ${cadTotal(palletTotal(count, palletPrice))}${
              showUsd ? ` CAD (${usdTotal(r2(count * r2(usdPallet)))})` : ""
            }`,
          ];
    });
    if (counts.length > 0) rows.push({ kind: "palletCounts", counts });
  }
  for (const c of oneTime) {
    // A die only a quantity left off the copy is made with.
    if (c.quantities && !breaks.some((b) => c.quantities?.includes(b.quantity))) continue;
    const free = isFreeTooling(c.status);
    const priced = !c.toConfirm && !free;
    rows.push({
      kind: "oneTime",
      label: oneTimePrintedLabel(c),
      price: priced ? cadTotal(c.amount) : null,
      says: free ? "No charge" : "To be confirmed",
      usd: showUsd && priced ? usdTotal(c.amount / usdSell) : "",
    });
  }
  return rows;
};

/**
 * What a quote's copy says under its prices: as it was sent, else its own terms, else Setup's.
 * A quote sent before terms were kept prints Setup's as they are.
 */
export const termsOf = (
  q: Pick<PdfQuote, "status" | "ownTerms" | "sentTerms">,
  settings: Pick<QuotingSettingsValue, "terms" | "closing" | "printValidUntil">,
): Pick<QuotingSettingsValue, "terms" | "closing" | "printValidUntil"> =>
  q.status !== "draft" && q.sentTerms !== null
    ? q.sentTerms
    : {
        terms: q.ownTerms ?? settings.terms,
        closing: settings.closing,
        printValidUntil: settings.printValidUntil,
      };

/** "Minimum order 500", "Lead time 10 working days": what a quote says of ordering the item. */
export const orderingLines = ({ ordering: o }: Pick<PdfQuote, "ordering">) => [
  ...(o.minQty === null ? [] : [`Minimum order ${formatInteger(o.minQty)}`]),
  ...(o.leadTimeDays === null ? [] : [`Lead time ${leadTimeText(o.leadTimeDays)}`]),
];

/** The multi-part quote these quotes print as; null when they are not all parts of one. */
export const setOf = (
  quotes: ReadonlyArray<PdfQuote>,
): Pick<QuoteSet, "id" | "name" | "priceBy" | "parts"> | null => {
  const set = quotes[0]?.set ?? null;
  if (set === null || quotes.some((q) => q.set?.id !== set.id || q.status === "lost")) return null;
  const parts = openParts(set.parts);
  return parts.length < 2 ? null : { id: set.id, name: set.name, priceBy: set.priceBy, parts };
};

/** A part of a multi-part quote as the customer reads it: its letter, and its rows. */
export interface PartRows {
  readonly letter: string;
  /** "2 in a set", for a part a set takes more than one of. */
  readonly lines: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<PdfRow>;
}

/**
 * The rows of one part: its own prices with those of the parts included in it, a note in place of
 * them for a part with none of its own, and its pallets and one-time charges either way.
 */
export const partRows = (
  item: PdfDocItem,
  items: ReadonlyArray<PdfDocItem>,
  set: Pick<QuoteSet, "priceBy" | "parts">,
  showDelivered: boolean,
  showUsd: boolean,
  usdSell: number,
): PartRows => {
  const part = set.parts.find((p) => p.quoteNo === item.quote.quoteNo);
  if (!part)
    return { letter: "", lines: [], rows: itemRows(item, showDelivered, showUsd, usdSell) };
  const lines =
    set.priceBy === "set" || set.parts.some((p) => p.perSet > 1)
      ? [`${formatInteger(part.perSet)} in a set`]
      : [];
  const letter = partLetter(part.seq);
  const noPrice =
    part.includedIn !== null
      ? `Included in part ${partLetter(part.includedIn)}`
      : set.priceBy === "set"
        ? "In the price of the set"
        : null;
  if (noPrice !== null) {
    const unpriced = { ...item, otherPrice: null };
    // An included part's freight is in the row of the part it is included in.
    const rows = itemRows(unpriced, showDelivered, showUsd, usdSell).filter(
      (r) => r.kind !== "break" && !(r.kind === "freight" && part.includedIn !== null),
    );
    return { letter, lines, rows: [{ kind: "span", text: noPrice, muted: false }, ...rows] };
  }
  const included = set.parts.filter((p) => p.includedIn === part.seq);
  if (included.length === 0) {
    return { letter, lines, rows: itemRows(item, showDelivered, showUsd, usdSell) };
  }
  const prices = partPrices(set.parts, part.seq);
  const breaks = item.quote.breaks.map((b) => {
    const price = prices.find((p) => Math.abs(p.quantity - b.quantity) < 0.005);
    if (!price) return b;
    const sets = b.quantity / part.perSet;
    // What each included part bills for the pieces that go with this many.
    const extra = included.map((p) => {
      const other = items.find((i) => i.quote.quoteNo === p.quoteNo)?.quote;
      const at = other?.breaks.find((x) => Math.abs(x.quantity - sets * p.perSet) < 0.005);
      return { times: p.perSet / part.perSet, at };
    });
    const sum = (own: number | null, of: (x: (typeof extra)[number]) => number | null) =>
      extra.reduce<number | null>((total, x) => {
        const more = of(x);
        return total === null || more === null ? null : total + more;
      }, own);
    return new QuoteBreak({
      ...b,
      unitPrice: price.unitPrice,
      total: sum(b.total, (x) => x.at?.total ?? null),
      deliveredUnitPrice: sum(b.deliveredUnitPrice, (x) =>
        x.at?.deliveredUnitPrice == null ? null : x.at.deliveredUnitPrice * x.times,
      ),
    });
  });
  const freight = item.quote.breaks.flatMap((b) => {
    const at = (of: PdfDocItem | undefined, quantity: number) =>
      of?.freight?.find((f) => Math.abs(f.quantity - quantity) < 0.005)?.total ?? 0;
    const total = included.reduce(
      (sum, p) =>
        sum +
        at(
          items.find((i) => i.quote.quoteNo === p.quoteNo),
          (b.quantity / part.perSet) * p.perSet,
        ),
      at(item, b.quantity),
    );
    return total > 0 ? [{ quantity: b.quantity, each: total / b.quantity, total }] : [];
  });
  const raised = { ...item, freight, quote: { ...item.quote, breaks } };
  return { letter, lines, rows: itemRows(raised, showDelivered, showUsd, usdSell) };
};

/** The price rows of a whole set, one for each number of sets every part is priced for. */
export const wholeSetRows = (
  set: Pick<QuoteSet, "priceBy" | "parts">,
  showUsd: boolean,
  usdSell: number,
): ReadonlyArray<Extract<PdfRow, { kind: "break" }>> =>
  set.priceBy !== "set"
    ? []
    : setPrices(set.parts).flatMap(({ sets, price }) =>
        price === null
          ? []
          : [
              {
                kind: "break" as const,
                quantity: `${formatInteger(sets)} ${sets === 1 ? "set" : "sets"}`,
                price: cadUnit(price),
                delivered: "",
                usd: showUsd ? usdUnit(roundUnitPrice(price / usdSell)) : "",
                unit: "a set",
                total: cadTotal(price * sets),
                totalUsd: showUsd ? usdTotal(r2(roundUnitPrice(price / usdSell) * sets)) : "",
              },
            ],
      );

/** What the whole set is called on the copy. */
export const setTitle = (set: Pick<QuoteSet, "name" | "parts">) =>
  set.name.trim() || "Complete set";
export const setContents = (set: Pick<QuoteSet, "parts">) =>
  set.parts.map((p) => `${formatInteger(p.perSet)} × ${partLetter(p.seq)}`).join(", ");

/** The customer's copy of the quotes in `input.items`, word for word, as one document. */
export const quotePdfData = (input: QuotePdfInput): QuotePdfData | null => {
  const { items, customer, seesContacts, showUsd } = input;
  const quotes = items.map((i) => i.quote);
  const first = quotes[0];
  if (!first) return null;
  const own = termsOf(first, input.settings);
  const settings = {
    ...input.settings,
    ...own,
    terms: showUsd ? termsForUsd(own.terms) : own.terms,
  };
  const accountInUsd = customer?.currencyCode === "USD";
  const set = setOf(quotes);
  const customerCode = first.customerCode ?? null;
  const usdSells = [...new Set(quotes.map((q) => usdSellOf(q, settings)))];
  const usdRateText =
    usdSells.length === 1
      ? String(usdSells[0])
      : `each item's exchange rate (${usdSells.join(", ")})`;
  const quoteDate =
    quotes
      .map((q) => q.quoteDate)
      .sort()
      .at(-1) ?? first.quoteDate;
  const validUntil = quotes.map((q) => q.validUntil).sort()[0] ?? first.validUntil;
  const numbers = quotes.map((q) => q.reference);
  const pick = (f: (q: PdfQuote) => string) => quotes.map(f).find((v) => v.trim() !== "") ?? "";
  const ofItem = items[0]?.itemPrices !== undefined;
  const note = pick((q) => q.copy.note);
  const special = pick((q) => q.copy.specialInstructions);
  const approvedBy = pick((q) => q.copy.approvedBy);
  // "Attn:" the copy's attention, else the quote's contact.
  const contactId = quotes.find((q) => q.contactId !== null)?.contactId ?? null;
  const quoteContact = input.contacts.find((c) => c.id === contactId);
  const contactName = quoteContact
    ? [quoteContact.forename, quoteContact.surname].filter(Boolean).join(" ")
    : "";
  const attention = pick((q) => q.copy.attention) || contactName;
  const shipToId = quotes.find((q) => q.copy.shipToAddressId !== null)?.copy.shipToAddressId;
  const shipTo = shipToAddress(input.addresses, shipToId ?? null);
  const anyDelivered = quotes.some(
    (q) => q.copy.showDelivered && copyBreaks(q).some((b) => b.deliveredUnitPrice !== null),
  );
  const customerName = customer?.name ?? first.customerName ?? customerCode ?? "";
  const nameOnly: Party = { name: customerName, lines: [] };

  const company = input.company;
  const contact = company
    ? [company.phone && `Phone ${company.phone}`, company.email].filter(Boolean)
    : [];

  const filled = (values: ReadonlyArray<string | null>) =>
    values.filter((v): v is string => v !== null && v.trim() !== "");
  const repLines = input.rep ? filled([input.rep.phone, input.rep.email]) : [];
  const { author } = first;
  // The rep who quotes their own account is named once, as the contact.
  const isRep = author !== null && author.repCode !== null && author.repCode === customer?.repCode;

  const terms = termsHeading(settings.terms);
  const extra = quoteTermsExtra({
    printValidUntil: settings.printValidUntil,
    validUntil,
    showUsd,
    accountInUsd,
    usdRateText,
    fromPriceList: items.some((i) =>
      copyBreaks(i.quote).some(
        (b) => b.unitPrice === null && i.itemPrices?.usdEach.has(b.quantity),
      ),
    ),
  });
  const showTerms = settings.terms.trim() !== "" || extra.length > 0;

  return {
    title:
      quotes.length === 1
        ? `${first.reference}${first.title.trim() ? ` - ${first.title.trim()}` : ""}`
        : `${ofItem ? "Items" : "Quotes"} ${numbers.join(", ")}`,
    reference: numbers.join(", "),
    of: ofItem ? "Item" : "Quote",
    company: company
      ? {
          name: company.name,
          lines: [
            ...companyAddressLines(company),
            ...(contact.length > 0 ? [contact.join(" · ")] : []),
          ],
        }
      : null,
    billTo:
      customerCode === null
        ? { kind: "none", text: "No customer picked on this quote." }
        : {
            kind: "party",
            attention: seesContacts && attention !== "" ? attention : null,
            party: customer && seesContacts ? customerParty(customer) : nameOnly,
          },
    shipTo:
      customerCode === null
        ? null
        : !seesContacts
          ? nameOnly
          : shipTo
            ? addressParty(customerName, shipTo)
            : customer
              ? customerParty(customer)
              : nameOnly,
    account: [
      { label: "Date", value: date(quoteDate) },
      {
        label: `${ofItem ? "Item" : "Quote"}${numbers.length > 1 ? "s" : " #"}`,
        value: numbers.join(", "),
        mono: "medium",
      },
      { label: "Account number", value: customerCode ?? "", mono: "regular" },
      ...(seesContacts
        ? [
            { label: "Phone", value: customer?.phone ?? "" },
            // The contact's own: the account's address is accounts payable's.
            { label: "Email", value: quoteContact?.email ?? "" },
          ]
        : []),
      { label: "Valid until", value: date(validUntil) },
    ],
    rep:
      customer?.repCode == null
        ? null
        : { name: input.rep?.description || customer.repCode, lines: repLines },
    preparedBy:
      author === null || isRep || (author.name.trim() === "" && author.email.trim() === "")
        ? null
        : {
            name: author.name.trim() || author.email,
            lines: filled([author.phone, author.name.trim() === "" ? null : author.email]),
          },
    note,
    columns: { delivered: anyDelivered, usd: showUsd, usdTotals: showUsd && accountInUsd },
    items: [
      ...items.map((item, i) => {
        const q = item.quote;
        const part =
          set === null
            ? null
            : partRows(item, items, set, anyDelivered, showUsd, usdSellOf(q, settings));
        const { title, lines } = itemTitleLines(q, item.description);
        return {
          key: q.quoteNo,
          ourRef:
            q.copy.ourRef !== ""
              ? { text: q.copy.ourRef, mono: false }
              : { text: q.reference, mono: true },
          yourRef: q.copy.yourRef,
          index: part ? `${part.letter}.` : items.length > 1 ? `${i + 1}.` : null,
          title,
          lines: [...lines, ...(part?.lines ?? []), ...orderingLines(q)],
          customerNotes: q.customerNotes.trim() !== "" ? q.customerNotes : "",
          join: q.copy.join || (item.description?.join ?? ""),
          printed: q.copy.printed || printedText(item.description),
          rows: part?.rows ?? itemRows(item, anyDelivered, showUsd, usdSellOf(q, settings)),
        };
      }),
      ...(set === null || set.priceBy !== "set"
        ? []
        : [
            {
              // Quote numbers are positive, so the set's own never meets one.
              key: -set.id,
              ourRef: { text: "", mono: false },
              yourRef: "",
              index: null,
              title: setTitle(set),
              lines: [setContents(set)],
              customerNotes: "",
              join: "",
              printed: "",
              rows: wholeSetRows(set, showUsd, usdSellOf(first, settings)),
            },
          ]),
    ],
    approval: settings.printApprovalLine ? { name: approvedBy } : null,
    special,
    closing: settings.closing.trim() === "" ? [] : textParagraphs(settings.closing),
    termsHeading: showTerms ? terms.heading : null,
    terms: showTerms ? withExtra(textParagraphs(terms.body), extra) : [],
  };
};

/**
 * The customer's copy of each quote on its own, in order: printed together, every quote starts
 * a new page (the owner, 2026-12-29). The parts of a multi-part quote are one quote to the
 * customer, on one copy from part A on.
 */
export const quotePdfPages = (input: QuotePdfInput): ReadonlyArray<QuotePdfData> =>
  groupedBySet(input.items).flatMap((items) => {
    const data = quotePdfData({ ...input, items });
    return data ? [data] : [];
  });

/** Each quote on its own, and the parts of a multi-part quote together where its first one is. */
export const groupedBySet = <I extends PdfDocItem>(
  items: ReadonlyArray<I>,
): ReadonlyArray<ReadonlyArray<I>> => {
  const seqOf = (item: I) =>
    item.quote.set?.parts.find((p) => p.quoteNo === item.quote.quoteNo)?.seq ?? 0;
  const done = new Set<number>();
  return items.flatMap((item) => {
    const set = setOf([item.quote]);
    if (set === null) return [[item]];
    if (done.has(set.id)) return [];
    done.add(set.id);
    return [
      items.filter((o) => setOf([o.quote])?.id === set.id).sort((a, b) => seqOf(a) - seqOf(b)),
    ];
  });
};
