import * as Schema from "effect/Schema";

/**
 * Quote numbers (docs/quoting.md, "Quote numbers"): the customer's three letters and one
 * sequence shared by every customer, so CPP0001, then AWP0002, then CPP0003. The letters are
 * the customer's quote code; a quote with no customer yet shows XXX. Quotes numbered before
 * the letters keep their bare number (10001).
 */

/** The letters on a quote with no customer. */
export const NO_CUSTOMER_QUOTE_CODE = "XXX";

/** Three capital letters, as stamped on a quote (XXX included). */
export const QuoteCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z]{3}$/)));
export type QuoteCode = typeof QuoteCode.Type;

/** A code a customer can own: three capital letters, not XXX. */
export const isCustomerQuoteCode = (code: string): boolean =>
  /^[A-Z]{3}$/.test(code) && code !== NO_CUSTOMER_QUOTE_CODE;

/** A quote's number as staff and customers see it: CPP0001, CPP12345, or 10001 (no letters). */
export const quoteReference = (code: string | null, quoteNo: number): string =>
  code === null ? String(quoteNo) : `${code}${String(quoteNo).padStart(4, "0")}`;

/** Words a company name carries that say nothing about it. */
const STOP_WORDS = new Set([
  "inc",
  "ltd",
  "limited",
  "co",
  "corp",
  "corporation",
  "the",
  "and",
  "of",
  "llc",
  "company",
  "ltee",
  "lt",
]);
const AZ = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * A quote code from the customer's name, as rl-erp suggests one: each word gives its first
 * letter, except a short all-capitals word (an acronym) which gives all its letters, so
 * "CP Packaging" is CPP and "Abbotsford Wine Products" is AWP. A code in `taken` is never
 * suggested: the third letter changes first (from the last word, then A-Z), then the last
 * two, then any code at all. `null` only when every code is taken.
 */
export const suggestQuoteCode = (name: string, taken: ReadonlySet<string>): string | null => {
  const words = name
    .replace(/&/g, " ")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== "" && !STOP_WORDS.has(w.toLowerCase()));
  let s = "";
  for (const w of words) {
    const letters = w.replace(/[^A-Za-z]/g, "");
    if (letters === "") continue;
    s += letters === letters.toUpperCase() && letters.length <= 4 ? letters : letters[0];
  }
  const last = (words.at(-1) ?? "").replace(/[^A-Za-z]/g, "").toUpperCase();
  s = s.toUpperCase();
  if (s.length < 3) s = `${s}${last.slice(1)}XXX`.slice(0, 3);
  s = s.slice(0, 3);
  const free = (c: string) => isCustomerQuoteCode(c) && !taken.has(c);
  if (free(s)) return s;
  for (const ch of last.slice(1) + AZ) {
    const c = s.slice(0, 2) + ch;
    if (free(c)) return c;
  }
  for (const a of AZ) for (const b of AZ) if (free(s[0] + a + b)) return s[0] + a + b;
  for (const a of AZ) for (const b of AZ) for (const c of AZ) if (free(a + b + c)) return a + b + c;
  return null;
};

/** Another customer already uses these letters (as its code, or on its quotes). */
export class QuoteCodeTaken extends Schema.TaggedError<QuoteCodeTaken>()("QuoteCodeTaken", {
  quoteCode: Schema.String,
  /** The customer that uses it. */
  customerCode: Schema.String,
}) {}
