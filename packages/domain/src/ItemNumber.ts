import * as Schema from "effect/Schema";

/**
 * Item numbers (docs/orderline-departures.md, "Item numbers"): the customer's letters and that
 * customer's own count from 1000, so CPP1000, CPP1001, and AWP1000. A new version of an item
 * adds a decimal: CPP1000, then CPP1000.1, then CPP1000.2. A quote takes the number its item
 * will have, so quote CPP1001 becomes item CPP1001. A quote with no customer yet shows XXX and
 * its own key (XXX0001).
 *
 * Items brought over from OrderlineBOX keep the item number they had (CPP252B, MSL5.3A).
 */

/** An item's number without its version: CPP1001, or an older one like CPP252B. */
export const ItemNo = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[A-Z0-9][A-Z0-9.-]{0,23}$/, { message: "An item number, like CPP1001" }),
  ),
);
export type ItemNo = typeof ItemNo.Type;

/** One version of an item as staff and customers see it: CPP1001, CPP1001.1 for version 2. */
export const itemNumber = (itemNo: string, versionNo: number | null = 1): string =>
  versionNo !== null && versionNo > 1 ? `${itemNo}.${versionNo - 1}` : itemNo;

/** The letters on a quote with no customer. */
export const NO_CUSTOMER_PREFIX = "XXX";

/** The letters a customer's item numbers start with: two to five capitals. */
export const ItemPrefix = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z]{2,5}$/)));
export type ItemPrefix = typeof ItemPrefix.Type;

/** Letters a customer can own: two to five capitals, not XXX. */
export const isCustomerItemPrefix = (prefix: string): boolean =>
  /^[A-Z]{2,5}$/.test(prefix) && prefix !== NO_CUSTOMER_PREFIX;

/**
 * The letters an account code starts with, when the rest is only digits (CPP001 gives CPP).
 * OrderlineBOX account codes were made from the customer's item letters.
 */
export const accountPrefix = (customerCode: string): string | null => {
  const letters = /^([A-Z]{2,5})\d*$/.exec(customerCode)?.[1];
  return letters !== undefined && isCustomerItemPrefix(letters) ? letters : null;
};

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
 * Three letters from the customer's name: each word gives its first
 * letter, except a short all-capitals word (an acronym) which gives all its letters, so
 * "CP Packaging" is CPP and "Abbotsford Wine Products" is AWP. Letters in `taken` is never
 * suggested: the third letter changes first (from the last word, then A-Z), then the last
 * two, then any three letters. `null` only when every three are taken.
 */
export const suggestItemPrefix = (name: string, taken: ReadonlySet<string>): string | null => {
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
  const free = (c: string) => isCustomerItemPrefix(c) && !taken.has(c);
  if (free(s)) return s;
  for (const ch of last.slice(1) + AZ) {
    const c = s.slice(0, 2) + ch;
    if (free(c)) return c;
  }
  for (const a of AZ) for (const b of AZ) if (free(s[0] + a + b)) return s[0] + a + b;
  for (const a of AZ) for (const b of AZ) for (const c of AZ) if (free(a + b + c)) return a + b + c;
  return null;
};

/** Another customer already uses these letters (as its own, or on its items or quotes). */
export class ItemPrefixTaken extends Schema.TaggedError<ItemPrefixTaken>()("ItemPrefixTaken", {
  itemPrefix: Schema.String,
  /** The customer that uses it. */
  customerCode: Schema.String,
}) {}
