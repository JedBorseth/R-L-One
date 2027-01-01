import type { Quote } from "@rl-one/domain";
import { quoteEngine } from "@rl-one/domain/quoting";
import { formatDate } from "@/lib/format";
import {
  itemRows,
  orderingLines,
  type PdfDocItem,
  type PdfRow,
  partRows,
  type QuotePdfInput,
  setContents,
  setOf,
  setTitle,
  usdSellOf,
  wholeSetRows,
} from "./pdf/quote-pdf-data";
import { quoteTermsExtra } from "./quote-copy";

/**
 * One quote as plain text, to paste into an email or send from orders@. It is written from the
 * rows the customer's copy prints (`itemRows`), so the two never say different things: a price
 * each or per M, delivered and US$ prices, pallets, and what is charged once (dies, plates),
 * "to be confirmed" included. Pure, as quote-pdf-data.ts is.
 */

/** What the text reads of what the PDF prints. */
export interface QuoteTextInput {
  readonly item: PdfDocItem;
  readonly settings: QuotePdfInput["settings"];
  /** The customer's account is in US dollars. */
  readonly accountInUsd: boolean;
  readonly showUsd: boolean;
}

/** "$1.379 each", or "$1,379.00 per M". */
const priced = (price: string, unit: string) => `${price} ${unit}`;

const rowText = (
  row: Extract<PdfRow, { kind: "break" }>,
  pieces: string,
  /** The account is billed in US$: so is the total. */
  usdTotals: boolean,
): string => {
  const more = [
    row.usd && priced(row.usd, row.unit),
    row.delivered && `${priced(row.delivered, row.unit)} delivered`,
    `${row.total} total`,
    usdTotals && row.totalUsd && `${row.totalUsd} total`,
  ].filter(Boolean);
  return `${row.quantity} ${pieces}: ${priced(row.price, row.unit)} (${more.join(", ")})`;
};

const inUsd = (usd: string) => (usd === "" ? "" : ` (${usd})`);

/** A quote's prices, pallets and one-time charges, in sentences. */
const rowsText = (rows: ReadonlyArray<PdfRow>, pieces: string, usdTotals: boolean) => {
  const of = <K extends PdfRow["kind"]>(kind: K) =>
    rows.filter((r): r is Extract<PdfRow, { kind: K }> => r.kind === kind);

  // A line above prices names them: one of the two ways a partition is priced.
  const lastPrice = rows.findLastIndex((r) => r.kind === "break");
  const prices = rows
    .slice(0, lastPrice + 1)
    .flatMap((row) =>
      row.kind === "break"
        ? [rowText(row, pieces, usdTotals)]
        : row.kind === "span"
          ? [`${row.text}:`]
          : [],
    );
  const notes = rows
    .slice(lastPrice + 1)
    .flatMap((row) => (row.kind === "span" ? [row.muted ? row.text : `${row.text}.`] : []));
  const pallets = of("pallet").map(
    (row) => `${row.label} are extra: ${row.price}${inUsd(row.usd)} per pallet.`,
  );
  const counts = of("palletCounts").flatMap((row) => row.counts);
  const freight = of("freight").map((row) => `${row.text}.`);
  const once = of("oneTime").map(
    (row) =>
      `${row.label}: ${row.price === null ? row.says.toLowerCase() : row.price + inUsd(row.usd)}`,
  );
  return {
    prices,
    more: [...notes, ...freight, ...pallets, ...counts],
    once: once.length === 0 ? [] : ["One-time charges, not in the prices above:", ...once],
  };
};

const unitOf = (q: Pick<Quote, "quoteType" | "copy">) =>
  q.copy.priceUnit === "per_set"
    ? "sets"
    : quoteEngine(q.quoteType).unit === "boxes"
      ? "boxes"
      : "pcs";

/** How the prices are in dollars, and until when they hold. */
const pricesHold = (
  q: PdfDocItem["quote"],
  usdSell: number,
  { accountInUsd, showUsd }: Pick<QuoteTextInput, "accountInUsd" | "showUsd">,
) => [
  `Prices in ${showUsd ? "CAD and US$" : "CAD"}, valid until ${formatDate(q.validUntil)}.`,
  ...quoteTermsExtra({
    printValidUntil: false,
    validUntil: q.validUntil,
    showUsd,
    accountInUsd,
    usdRateText: String(usdSell),
  }),
];

const paragraphs = (parts: ReadonlyArray<ReadonlyArray<string>>) =>
  parts
    .filter((part) => part.length > 0)
    .map((part) => part.join("\n"))
    .join("\n\n");

const filled = (lines: ReadonlyArray<string>) => lines.filter((line) => line.trim() !== "");
const notesOf = (q: PdfDocItem["quote"]) => filled([q.customerNotes.trim()]);

export const quoteText = ({ item, settings, accountInUsd, showUsd }: QuoteTextInput): string => {
  const { quote: q } = item;
  const usdSell = usdSellOf(q, settings);
  const { prices, more, once } = rowsText(
    itemRows(item, true, showUsd, usdSell),
    unitOf(q),
    accountInUsd,
  );
  return paragraphs([
    filled([
      `Quote ${q.reference}${q.customerName ? ` for ${q.customerName}` : ""}`,
      q.title || q.description,
      ...(q.title && q.description ? [q.description] : []),
    ]),
    prices,
    more,
    once,
    orderingLines(q).map((line) => `${line}.`),
    pricesHold(q, usdSell, { accountInUsd, showUsd }),
    notesOf(q),
  ]);
};

/**
 * The text of what goes out together: one quote, or every part of a multi-part quote, each
 * under its letter, then the price of the set when it has one.
 */
export const quotesText = ({
  items,
  settings,
  accountInUsd,
  showUsd,
}: Omit<QuoteTextInput, "item"> & {
  readonly items: ReadonlyArray<QuoteTextInput["item"]>;
}): string => {
  const [first] = items;
  if (first === undefined) return "";
  const set = setOf(items.map((item) => item.quote));
  if (set === null) return quoteText({ item: first, settings, accountInUsd, showUsd });
  const customer = first.quote.customerName;
  const usdSell = usdSellOf(first.quote, settings);
  const whole = wholeSetRows(set, showUsd, usdSell).map((row) =>
    // Its quantity says "500 sets".
    rowText(row, "", accountInUsd).replace(" :", ":"),
  );
  return paragraphs([
    filled([
      `Quote ${items.map((item) => item.quote.reference).join(", ")}${customer ? ` for ${customer}` : ""}`,
      set.name,
    ]),
    ...items.flatMap((item) => {
      const { quote: q } = item;
      const part = partRows(item, items, set, true, showUsd, usdSellOf(q, settings));
      const { prices, more, once } = rowsText(part.rows, unitOf(q), accountInUsd);
      return [
        [
          `Part ${part.letter}: ${q.title || q.description}`,
          ...filled([q.title ? q.description : ""]),
          ...[...part.lines, ...orderingLines(q)].map((line) => `${line}.`),
          ...prices,
          ...more,
          ...once,
          ...notesOf(q),
        ],
      ];
    }),
    whole.length === 0 ? [] : [`${setTitle(set)} (${setContents(set)}):`, ...whole],
    pricesHold(first.quote, usdSell, { accountInUsd, showUsd }),
  ]);
};
