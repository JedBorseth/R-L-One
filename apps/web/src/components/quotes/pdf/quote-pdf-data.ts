import {
  type CompanySettings,
  type Contact,
  type Customer,
  type DeliveryAddress,
  palletsFor,
  palletTotal,
  type Quote,
  type QuoteBreak,
  type QuotePriceUnit,
  type QuotingSettingsValue,
} from "@rl-one/domain";
import {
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
  termsHeading,
  textParagraphs,
  usdTotal,
  usdUnit,
  withExtra,
} from "@/components/quotes/quote-copy";
import { companyAddressLines } from "@/lib/company-address";
import { date, formatInteger } from "@/lib/format";
import { countPallets } from "@/lib/pallet-charge";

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
>;

/** A quote with what its engine says about it: `describeQuote(quote, ctx)` (quote-copy.ts). */
export type PdfDocItem = Omit<DocItem, "quote"> & { readonly quote: PdfQuote };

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
  readonly contacts: ReadonlyArray<Pick<Contact, "id" | "forename" | "surname">>;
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
    }
  /** Spans from Quantity to the end: "Pallets included", "No prices on this quote yet." */
  | { readonly kind: "span"; readonly text: string; readonly muted: boolean }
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
  readonly columns: { readonly delivered: boolean; readonly usd: boolean };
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

const itemRows = (
  item: PdfDocItem,
  showDelivered: boolean,
  showUsd: boolean,
  usdSell: number,
): ReadonlyArray<PdfRow> => {
  const { quote: q, oneTime, perPallet } = item;
  const breaks = copyBreaks(q);
  const perM = q.copy.priceUnit === "per_m";
  const unitWord = UNIT_WORDS[q.copy.priceUnit];
  const delivered = showDelivered && q.copy.showDelivered;
  const palletPrice = breaks.length === 0 ? null : q.copy.palletPrice;
  const palletSize = q.copy.palletSize.trim();
  const cadPrice = (v: number | null) =>
    perM ? cadTotal(v === null ? null : v * 1000) : cadUnit(v);
  const usdPrice = (v: number | null) =>
    perM ? usdTotal(v === null ? null : v * 1000) : usdUnit(v);
  const rows: Array<PdfRow> = [];
  if (breaks.length === 0 && oneTime.length === 0) {
    rows.push({ kind: "span", text: "No prices on this quote yet.", muted: true });
  }
  const breakRow = (
    b: Pick<QuoteBreak, "quantity" | "unitPrice" | "deliveredUnitPrice" | "total">,
  ): PdfRow => ({
    kind: "break",
    quantity: formatInteger(b.quantity),
    price: cadPrice(b.unitPrice),
    delivered: delivered && b.deliveredUnitPrice !== null ? cadPrice(b.deliveredUnitPrice) : "",
    usd: showUsd
      ? usdPrice(b.unitPrice === null ? null : roundUnitPrice(b.unitPrice / usdSell))
      : "",
    unit: unitWord,
    total: cadTotal(b.total),
  });
  const other = item.otherPrice;
  if (other && breaks.length > 0) rows.push({ kind: "span", text: other.ownLabel, muted: false });
  for (const b of breaks) rows.push(breakRow(b));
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
  if (palletPrice === 0) rows.push({ kind: "span", text: "Pallets included", muted: false });
  if (palletPrice !== null && palletPrice > 0) {
    rows.push({
      kind: "pallet",
      label: palletSize !== "" ? `${palletSize} pallets` : "Pallets",
      price: cadTotal(palletPrice),
      usd: showUsd ? usdTotal(palletPrice / usdSell) : "",
    });
    const counts = breaks.flatMap((b) => {
      const count = palletsFor(b.quantity, perPallet);
      return count === null
        ? []
        : [
            `${formatInteger(b.quantity)}: ${countPallets(count)}, ${cadTotal(palletTotal(count, palletPrice))}`,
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

/** The customer's copy of the quotes in `input.items`, word for word, as one document. */
export const quotePdfData = (input: QuotePdfInput): QuotePdfData | null => {
  const { items, settings, customer, seesContacts, showUsd } = input;
  const quotes = items.map((i) => i.quote);
  const first = quotes[0];
  if (!first) return null;
  const customerCode = first.customerCode ?? null;
  const usdSellOf = (q: PdfQuote) => {
    const d = ratesOfQuote(q, settings as QuotingSettingsValue).usdSell;
    return d > 0 ? d : 1;
  };
  const usdSells = [...new Set(quotes.map(usdSellOf))];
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
    accountInUsd: customer?.currencyCode === "USD",
    usdRateText,
  });
  const showTerms = settings.terms.trim() !== "" || extra.length > 0;

  return {
    title:
      quotes.length === 1
        ? `${first.reference}${first.title.trim() ? ` - ${first.title.trim()}` : ""}`
        : `Quotes ${numbers.join(", ")}`,
    reference: numbers.join(", "),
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
        label: numbers.length > 1 ? "Quotes" : "Quote #",
        value: numbers.join(", "),
        mono: "medium",
      },
      { label: "Account number", value: customerCode ?? "", mono: "regular" },
      ...(seesContacts
        ? [
            { label: "Phone", value: customer?.phone ?? "" },
            { label: "Email", value: customer?.email ?? "" },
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
    columns: { delivered: anyDelivered, usd: showUsd },
    items: items.map((item, i) => {
      const q = item.quote;
      const { title, lines } = itemTitleLines(q, item.description);
      return {
        key: q.quoteNo,
        ourRef:
          q.copy.ourRef !== ""
            ? { text: q.copy.ourRef, mono: false }
            : { text: q.reference, mono: true },
        yourRef: q.copy.yourRef,
        index: items.length > 1 ? `${i + 1}.` : null,
        title,
        lines,
        customerNotes: q.customerNotes.trim() !== "" ? q.customerNotes : "",
        join: q.copy.join,
        printed: q.copy.printed || printedText(item.description),
        rows: itemRows(item, anyDelivered, showUsd, usdSellOf(q)),
      };
    }),
    approval: settings.printApprovalLine ? { name: approvedBy } : null,
    special,
    closing: settings.closing.trim() === "" ? [] : textParagraphs(settings.closing),
    termsHeading: showTerms ? terms.heading : null,
    terms: showTerms ? withExtra(textParagraphs(terms.body), extra) : [],
  };
};

/**
 * The customer's copy of each quote on its own, in order: printed together, every quote starts
 * a new page (the owner, 2026-12-29).
 */
export const quotePdfPages = (input: QuotePdfInput): ReadonlyArray<QuotePdfData> =>
  input.items.flatMap((item) => {
    const data = quotePdfData({ ...input, items: [item] });
    return data ? [data] : [];
  });
