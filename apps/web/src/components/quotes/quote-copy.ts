import { type Customer, type DeliveryAddress, Quote, QuoteBreak } from "@rl-one/domain";
import {
  coloursText,
  type OneTimeCharge,
  type OtherPrice,
  otherWayBreak,
  otherWayRun,
  perPalletOfResult,
  type QuoteDescription,
  type QuoteFreight,
  type QuotingContext,
  quoteEngine,
  quoteFreight,
  ratesOfQuote,
  runQuote,
  storedOtherPrice,
  withQuoteRates,
} from "@rl-one/domain/quoting";
import { date } from "@/lib/format";

/**
 * The words and numbers of the customer's copy of a quote, worked out once for everything that
 * shows it: the PDF (pdf/quote-pdf-data.ts), the send dialog's quote text, the editor and the
 * terms preview on Setup. Pure: no React, no router, no RPC.
 */

/** A price each prints to 3 decimals; a price per M, like a total, to the cent. */
const unitNumFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const standardNumFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const moneyFormat = (currency: "CAD" | "USD", unit: boolean) => (v: number | null) => {
  // Prices are null for staff without prices.view (who aren't offered printing).
  if (v === null) return "—";
  const text = (unit ? unitNumFormat : standardNumFormat).format(v);
  return currency === "USD" ? `US$${text}` : `$${text}`;
};
/** "$0.523": a price each. */
export const cadUnit = moneyFormat("CAD", true);
/** "$1,046.00": a total, or a price per M. */
export const cadTotal = moneyFormat("CAD", false);
export const usdUnit = moneyFormat("USD", true);
export const usdTotal = moneyFormat("USD", false);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What the engine warned of when the quote was saved; none for staff who don't see the results. */
export const savedWarnings = (results: unknown): ReadonlyArray<string> => {
  const warnings = (results as { readonly warnings?: unknown } | null)?.warnings;
  return Array.isArray(warnings) ? warnings.filter((w) => typeof w === "string") : [];
};

/** The stored result's one-time charges (the server's numbers), read tolerantly. */
export const storedOneTime = (results: unknown): ReadonlyArray<OneTimeCharge> | null => {
  if (!isRecord(results) || !Array.isArray(results.oneTime)) return null;
  return results.oneTime.filter(
    (c): c is OneTimeCharge =>
      isRecord(c) && typeof c.label === "string" && typeof c.amount === "number",
  );
};

/** A quote with what its engine says about it, as the copy prints it. */
export interface DocItem {
  readonly quote: Quote;
  readonly description: QuoteDescription | null;
  readonly oneTime: ReadonlyArray<OneTimeCharge>;
  /** A second price for each break, printed under its own. */
  readonly otherPrice?: OtherPrice | null | undefined;
  /** Pieces per pallet; null when not known. */
  readonly perPallet: number | null;
  /** The freight beside each price; left out or empty when there is none. */
  readonly freight?: ReadonlyArray<QuoteFreight> | undefined;
}

/**
 * What the engine says about `quote` for its copy, priced at the quote's own exchange rates. A
 * quote whose copy gives only one of its two prices reads as that one all through.
 */
export const describeQuote = (quote: Quote, setupCtx: QuotingContext): DocItem => {
  const item = describeSaved(quote, setupCtx);
  const other = item.otherPrice ?? null;
  if (other === null || quote.copy.prices === "both") return item;
  if (quote.copy.prices === "own") return { ...item, otherPrice: null };
  const ctx = withQuoteRates(setupCtx, ratesOfQuote(quote, setupCtx.settings));
  const way = otherWayRun(quote.quoteType, quote.inputs, ctx);
  return {
    ...item,
    quote: new Quote({
      ...quote,
      breaks: quote.breaks.flatMap((b) => {
        const at = otherWayBreak(other, b);
        return at === null ? [] : [new QuoteBreak({ ...at })];
      }),
    }),
    description: way?.run.description ?? item.description,
    perPallet: way ? perPalletOfResult(way.run.result) : item.perPallet,
    otherPrice: null,
  };
};

const describeSaved = (quote: Quote, setupCtx: QuotingContext): DocItem => {
  const ctx = withQuoteRates(setupCtx, ratesOfQuote(quote, setupCtx.settings));
  const savedOneTime = storedOneTime(quote.results);
  const perPallet = perPalletOfResult(quote.results);
  try {
    if (savedOneTime !== null) {
      // Stored results already hold one-time charges; skip re-running full costing on print.
      const engine = quoteEngine(quote.quoteType);
      const inputs = engine.normalize(quote.inputs, ctx);
      return {
        quote,
        description: engine.describe(inputs, ctx),
        oneTime: savedOneTime,
        otherPrice: storedOtherPrice(quote.results),
        perPallet,
        freight: quoteFreight(quote.results),
      };
    }
    const run = runQuote(quote.quoteType, quote.inputs, ctx);
    return {
      quote,
      description: run.description,
      oneTime: run.result.oneTime,
      otherPrice: run.result.otherPrice ?? null,
      perPallet: perPalletOfResult(run.result),
      freight: quoteFreight(run.result),
    };
  } catch {
    return { quote, description: null, oneTime: savedOneTime ?? [], perPallet };
  }
};

/**
 * The Printed column when the quote's copy leaves it blank: the colours the quote's own
 * description prints with (by name once they are named), so the column never says PLAIN under
 * "Printed 1 colour".
 */
export const printedText = (d: QuoteDescription | null): string =>
  d?.colours === undefined
    ? d?.lines.includes("Printed")
      ? "Printed"
      : ""
    : d.colours > 0
      ? coloursText(d.colours, d.inks)
      : "PLAIN";

/** The breaks a quote prints: those with a quantity that the copy does not leave off. */
export const copyBreaks = (q: Pick<Quote, "breaks" | "copy">): ReadonlyArray<QuoteBreak> => {
  const hidden = new Set(q.copy.hiddenQuantities.map((h) => Math.round(h * 100)));
  return q.breaks.filter((b) => b.quantity > 0 && !hidden.has(Math.round(b.quantity * 100)));
};

/** What a party block prints: a name and the lines under it. */
export interface Party {
  readonly name: string;
  readonly lines: ReadonlyArray<string>;
}

const placeLine = (a: { city: string; region: string | null; postcode: string }) =>
  [a.city, a.region ?? "", a.postcode].filter((s) => s.trim() !== "").join(" ");

export const customerParty = (c: Customer): Party => ({
  name: c.name,
  lines: [...c.addressLines.filter((l) => l.trim() !== ""), placeLine(c)].filter(Boolean),
});

export const addressParty = (customerName: string, a: DeliveryAddress): Party => ({
  name: a.name.trim() || customerName,
  lines: [...a.addressLines.filter((l) => l.trim() !== ""), placeLine(a)].filter(Boolean),
});

/** Ship to: the chosen delivery address, else the default one, else the only one in use. */
export const shipToAddress = (
  addresses: ReadonlyArray<DeliveryAddress>,
  shipToId: number | null,
): DeliveryAddress | null => {
  const active = addresses.filter((a) => a.active);
  return (
    (shipToId === null ? undefined : addresses.find((a) => a.id === shipToId)) ??
    addresses.find((a) => a.isDefault) ??
    (active.length === 1 ? active[0]! : null)
  );
};

/**
 * An item's heading and the lines under it. Every type's first line is its title written out in
 * full ("SW RSC · 12 × 9 × 13 in ID (outside …)" for "SW RSC 12 × 9 × 13 ID"), so the size prints
 * once: as the heading when nobody typed a title, else as the first line under the typed one.
 */
export const itemTitleLines = (
  q: Pick<Quote, "title" | "description">,
  d: QuoteDescription | null,
): { readonly title: string; readonly lines: ReadonlyArray<string> } => {
  const typed = q.title.trim();
  const full = d?.lines[0];
  const title = typed || full || d?.title || q.description;
  const lines = (
    d
      ? typed || full === undefined
        ? d.lines
        : d.lines.slice(1)
      : q.description && q.description !== title
        ? [q.description]
        : []
  ).filter((l) => l.trim() !== "" && l !== title);
  return { title, lines };
};

/**
 * The terms as a copy with US$ prices on it prints them. Setup's own words say the prices are in
 * Canadian dollars, which beside a US$ column is only half of it.
 */
export const termsForUsd = (terms: string) =>
  terms.replace(
    /\b(prices are in) canadian dollars\b/i,
    "$1 Canadian dollars and US dollars, as marked",
  );

/**
 * The lines the copy adds after the terms: how long the prices hold, and what the US$ prices
 * mean.
 */
export const quoteTermsExtra = (o: {
  readonly printValidUntil: boolean;
  readonly validUntil: string;
  readonly showUsd: boolean;
  readonly accountInUsd: boolean;
  readonly usdRateText: string;
  /** Some US$ prices are the customer's price list's, not the Canadian price converted. */
  readonly fromPriceList?: boolean;
}): ReadonlyArray<string> => [
  ...(o.printValidUntil ? [`Prices are valid until ${date(o.validUntil)}.`] : []),
  ...(o.showUsd
    ? [
        o.accountInUsd
          ? `Orders on your account are priced and invoiced at the US$ prices${o.fromPriceList ? "" : ` (the Canadian dollar price ÷ ${o.usdRateText})`}.`
          : `US$ prices are for reference: the Canadian dollar price ÷ ${o.usdRateText}. Invoices follow your account's currency.`,
      ]
    : []),
];

/*
 * Terms and the closing as the quoting settings hold them, printed as typed: every line on a
 * line of its own, a blank line between paragraphs. A line that starts with its own number or
 * bullet ("1.", "a)", "-", "•") keeps it with the text hung after it, so a wrapped line lines
 * up under the text. Lines are never split across columns or pages.
 */

export interface TextLine {
  /** "1.", "a)", "•": the line's own number or bullet; null for a plain line. */
  readonly marker: string | null;
  readonly text: string;
  /** Leading spaces, in steps of two (a tab is four), capped at four steps. */
  readonly indent: number;
}

const MARKER =
  /^(\(?\d{1,3}(?:\.\d{1,3})*[.)]|\(?[A-Za-z][.)]|[-*•–●▪◦‣·])\s*(?<=\s|[•●▪◦‣·])(\S.*)$/;

const parseLine = (raw: string): TextLine => {
  const lead = /^[ \t]*/.exec(raw)?.[0] ?? "";
  const width = [...lead].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0);
  const indent = Math.min(4, Math.floor(width / 2));
  const body = raw.trim();
  const m = MARKER.exec(body);
  if (!m) return { marker: null, text: body, indent };
  const mark = m[1] ?? "";
  return { marker: /^[-*•–●▪◦‣·]$/.test(mark) ? "•" : mark, text: m[2] ?? "", indent };
};

/** The text's paragraphs (split at blank lines), each a list of its lines. */
export const textParagraphs = (text: string): ReadonlyArray<ReadonlyArray<TextLine>> =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) =>
      p
        .split("\n")
        .filter((l) => l.trim() !== "")
        .map(parseLine),
    )
    .filter((p) => p.length > 0);

/**
 * `paragraphs` with the document's own lines added: to the end of the last paragraph, or the one
 * before it when the last is a closing line ("Thank you for your business"), which stays last.
 * Among bullets they are bullets too.
 */
export const withExtra = (
  paragraphs: ReadonlyArray<ReadonlyArray<TextLine>>,
  extra: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<TextLine>> => {
  if (extra.length === 0) return paragraphs;
  const last = paragraphs.at(-1);
  const closing = paragraphs.length > 1 && last?.length === 1 && last[0]?.marker === null;
  const at = Math.max(0, paragraphs.length - (closing ? 2 : 1));
  const into = paragraphs[at] ?? [];
  const before = into.at(-1);
  const bullet = before?.marker === "•";
  const added = extra.map(
    (text): TextLine => ({
      marker: bullet ? "•" : null,
      text,
      indent: bullet ? before.indent : 0,
    }),
  );
  return [...paragraphs.slice(0, at), [...into, ...added], ...paragraphs.slice(at + 1)];
};

/**
 * The terms' heading and the text under it: their own first line when they start with a heading
 * ("Terms and conditions", then a blank line), else "Terms" over the whole text.
 */
export const termsHeading = (text: string): { readonly heading: string; readonly body: string } => {
  const [first, ...rest] = text
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n/);
  const own =
    first !== undefined &&
    rest.length > 0 &&
    first.length <= 60 &&
    !first.includes("\n") &&
    /\bterms\b/i.test(first) &&
    !/[.;]$/.test(first);
  return own ? { heading: first, body: rest.join("\n\n") } : { heading: "Terms", body: text };
};
