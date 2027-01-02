import * as Schema from "effect/Schema";
import { dateText, LIMITS } from "./Common.ts";

/**
 * Numbers and dates that could be right but are probably a slip: a digit or two too many, a price
 * typed in the quantity, a date in the wrong year. Nobody is refused one; whoever saves it is shown the figures and asked "Is that
 * right?" once (docs/surprising-numbers.md). What no number may pass is `LIMITS`.
 */

/** More than this many times what the record explains is asked about: a digit or two too many. */
const TIMES = 10;

/**
 * What a box plant's lines stay under, for a number with nothing on record to go by. Set from the
 * records the plant works with: each is a few times the largest of its kind there, so that a big
 * order somebody means asks now and then and an ordinary one never does.
 */
export const SANE = {
  /** Pieces, sheets or pounds on one line, or in one price break. */
  quantity: 100_000,
  /** One price, for each of ten or more. */
  priceEach: 1_000,
  /** What a line, or a price break, comes to. */
  lineValue: 250_000,
  /** One charge: a die, plates, freight; and the price of one of something bought singly. */
  charge: 25_000,
  /** Extra sheets on top of what the boxes take, in %. */
  oversPct: 50,
} as const;

/** Up to this many pieces is an ordinary order, however few the item has gone out in before. */
const ORDINARY = 5_000;

/** What one line can't come to: near what the database holds. */
const TOO_MUCH = 100_000_000_000;

const number = (n: number) => n.toLocaleString("en-CA", { maximumFractionDigits: 2 });
const money = (n: number) =>
  `$${n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: n < 10 ? 4 : 2 })}`;

/**
 * What to ask when a typed quantity is far more than the record it belongs to can explain, with
 * the figures; null when it isn't. `explains` is the largest figure on that record, 0 when there
 * is none, and `what` names it: "the 400 in stock".
 */
export const surprising = (
  typed: number,
  explains: number,
  what: (figure: string) => string,
): string | null => {
  if (!Number.isFinite(typed)) return null;
  const size = Math.abs(typed);
  const known = Math.abs(explains);
  if (known > 0) {
    return size > known * TIMES
      ? `${number(size)} is ${number(Math.floor(size / known))} times ${what(number(known))}.`
      : null;
  }
  return size > SANE.quantity ? `${number(size)} is a lot, with nothing on record to go by.` : null;
};

/** Sheets issued past what a job is to be issued that are never asked about: a handful of spares. */
const SPARE_SHEETS = 50;

/**
 * What to ask when a job would have far more sheets than it is to be issued (`needs`, the overage
 * included): over twice as many, and over 50 more. Both in the job's own sheets, which `converted` says
 * when the sheets issued are of another size. Null when it wouldn't.
 */
export const tooManySheets = (
  woNo: number,
  needs: number,
  issued: number,
  converted = false,
): string | null =>
  issued > needs * 2 && issued > needs + SPARE_SHEETS
    ? `Job ${woNo} needs ${number(needs)} ${needs === 1 ? "sheet" : "sheets"}. This makes ${number(Math.round(issued))} issued${converted ? ", counted in its own sheets" : ""}.`
    : null;

/** More hours than one booking can hold without somebody working round the clock. */
export const longHours = (hours: number): string | null =>
  hours > 24 ? `${number(hours)} hours is more than a day.` : null;

/** A line of an order, a PO or a quote, and the most its item has been before. */
export interface LineToDoubt {
  /** What it is of, as staff know it: an item number. "" when it has none. */
  readonly name: string;
  readonly quantity: number;
  /** What one comes to, and the whole line; null for whoever may not see it. */
  readonly each: number | null;
  readonly value: number | null;
  /** The most of it ever ordered, 0 when it never was. */
  readonly most: number;
  /** The most one of it has ever cost, 0 when nobody knows. */
  readonly dearest: number;
}

/**
 * What a record's new figure is held against: the highest on other records, or what it `stood` at
 * when that is higher. A first figure of 10 explains nothing by itself, so with no other record it
 * counts only once it was past the `sane` one, and so was asked about already.
 */
export const onRecord = (others: number, stood: number, sane: number): number =>
  others > 0 || stood > sane ? Math.max(others, stood) : 0;

/** What is surprising about a line, a sentence each; none for an ordinary one. */
export const doubtsAbout = (line: LineToDoubt): ReadonlyArray<string> => {
  const { name, quantity, each, value, most, dearest } = line;
  const it = name === "" ? "it" : name;
  const of = name === "" ? "" : ` for ${name}`;
  const doubts: Array<string> = [];
  const many =
    quantity > ORDINARY
      ? surprising(quantity, most, (n) => `the most ever ordered of ${it}, ${n}`)
      : null;
  if (many !== null) doubts.push(many);
  if (each !== null) {
    if (dearest > 0) {
      if (each > dearest * TIMES) {
        doubts.push(
          `${money(each)} each is ${number(Math.floor(each / dearest))} times the highest price of ${it} before, ${money(dearest)}.`,
        );
      }
    } else if (each > (quantity >= 10 ? SANE.priceEach : SANE.charge)) {
      doubts.push(`${money(each)} each is a lot${of}, with no price on record to go by.`);
    }
  }
  if (value !== null && each !== null && value > SANE.lineValue) {
    doubts.push(`${number(quantity)}${of} at ${money(each)} each comes to ${money(value)}.`);
  }
  return doubts;
};

/** What is surprising about one charge; null for an ordinary one. */
export const doubtfulCharge = (what: string, amount: number): string | null =>
  Math.abs(amount) > SANE.charge
    ? `${what} at ${money(Math.abs(amount))} is a lot for one charge.`
    : null;

/** What a quote's box calls the extra sheets: a question names the box it is about. */
export type OversWord = "overs" | "spoilage";

export const doubtfulOvers = (pct: number, word: OversWord = "overs"): string | null =>
  pct > SANE.oversPct
    ? `${number(pct)}% ${word} is a lot: ${number(pct)} extra sheets for every 100 the job needs.`
    : null;

/** Why overs can't be taken: more extra sheets than the job itself needs. */
export const tooManyOvers = (pct: number, word: OversWord = "overs"): string | null =>
  pct > LIMITS.overs
    ? `${number(pct)}% ${word} is too much. It can be at most ${number(LIMITS.overs)}%`
    : null;

/** Why a line can't be taken: its quantity and price each pass, but together can't be meant. */
export const tooMuchForOneLine = (quantity: number, price: number, value = quantity * price) =>
  value < TOO_MUCH
    ? null
    : `${number(quantity)} at ${money(price)} is too much for one line. Check the quantity and the price`;

/** One price of a quote: what it is for, and what it comes to. */
export interface BreakToDoubt {
  readonly quantity: number;
  /**
   * The price quoted, and what the quote works out at; null for whoever may not see them. What it
   * works out at is null too when the costs behind it are only part of the real ones.
   */
  readonly unitPrice: number | null;
  readonly calcUnitPrice: number | null;
  readonly total: number | null;
}

/** What is surprising about one price of a quote, a sentence each. */
export const doubtsAboutBreak = (b: BreakToDoubt): ReadonlyArray<string> => {
  const each = b.unitPrice ?? 0;
  const worked = b.calcUnitPrice ?? 0;
  return [
    ...(worked > 0 && each > worked * TIMES
      ? [
          `${money(each)} each for ${number(b.quantity)} is ${number(Math.floor(each / worked))} times the ${money(worked)} it works out at.`,
        ]
      : []),
    ...doubtsAbout({
      name: "",
      quantity: b.quantity,
      each: b.unitPrice,
      value: b.total,
      most: 0,
      // A price was just held against what the quote works out at; without one, against a sane one.
      dearest: worked > 0 ? each : 0,
    }),
  ];
};

/** Why a quote can't be kept: a number on it is past what one may be. */
export const tooMuchOnQuote = (
  breaks: ReadonlyArray<BreakToDoubt & { readonly deliveredUnitPrice: number | null }>,
  charges: ReadonlyArray<{ readonly label: string; readonly amount: number }>,
): string | null => {
  for (const b of breaks) {
    if (b.quantity > LIMITS.quantity) {
      return `The quantity ${number(b.quantity)} is too big. It can be at most ${number(LIMITS.quantity)}`;
    }
    const price = Math.max(b.unitPrice ?? 0, b.calcUnitPrice ?? 0, b.deliveredUnitPrice ?? 0);
    if (price > LIMITS.price) {
      return `The price each for ${number(b.quantity)} is too big. It can be at most ${money(LIMITS.price)}`;
    }
    const line = tooMuchForOneLine(b.quantity, price);
    if (line !== null) return line;
  }
  const charge = charges.find((c) => c.amount > LIMITS.amount);
  return charge === undefined
    ? null
    : `The charge ${charge.label} is too big. It can be at most ${money(LIMITS.amount)}`;
};

/**
 * The days a document's date stays within, seen from today. Terms and month ends are well inside
 * them; a date typed with the wrong year is not.
 */
export const SANE_DATE = { ahead: 60, back: 366 } as const;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** What is surprising about the date of a document, which `what` names; null for an ordinary one. */
export const doubtfulDate = (what: string, date: string, today: string): string | null => {
  const days = dayNumber(date) - dayNumber(today);
  return days > SANE_DATE.ahead
    ? `The ${what}, ${dateText(date)}, is ${number(days)} days from now.`
    : days < -SANE_DATE.back
      ? `The ${what}, ${dateText(date)}, is ${number(-days)} days ago.`
      : null;
};

/** What is surprising about the day something not yet here is due; null when it is still to come. */
export const doubtfulDue = (date: string, today: string): string | null =>
  date < today ? `The due date ${dateText(date)} has already passed.` : null;

/** The most doubts one question lists. */
const SHOWN = 4;

/** The doubts as one question, to ask once; null when there are none. */
export const questionOf = (doubts: ReadonlyArray<string>): string | null => {
  const each = [...new Set(doubts)];
  if (each.length === 0) return null;
  const more = each.length - SHOWN;
  return [...each.slice(0, SHOWN), ...(more > 0 ? [`And ${more} more like it.`] : [])].join(" ");
};

/**
 * A save holds a number that is probably a slip, and nothing was saved: ask `question`, which has
 * the figures, and send the save again with it in `SAID_YES_HEADER` if the answer is yes.
 */
export class NeedsConfirming extends Schema.TaggedError<NeedsConfirming>()("NeedsConfirming", {
  question: Schema.String,
}) {}

/** Carries the questions whoever is saving said yes to (`encodeSaidYes`). */
export const SAID_YES_HEADER = "x-rl-one-said-yes";

/** Headers hold plain letters only. */
export const encodeSaidYes = (questions: ReadonlyArray<string>) =>
  encodeURIComponent(JSON.stringify(questions));

/** The questions in the header; none when it is missing or nonsense. */
export const decodeSaidYes = (header: string | undefined): ReadonlyArray<string> => {
  if (header === undefined) return [];
  try {
    const read: unknown = JSON.parse(decodeURIComponent(header));
    return Array.isArray(read) ? read.filter((q) => typeof q === "string") : [];
  } catch {
    return [];
  }
};
