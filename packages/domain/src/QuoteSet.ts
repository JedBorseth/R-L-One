import * as Schema from "effect/Schema";
import { NonNegative, PositiveInt, RowId } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";

/**
 * Quotes for one customer that are sold together, each a part with a letter, its own prices and how
 * many of it one set takes. A part can be included in another part's price.
 */

const QuotePriceBy = Schema.Literals(["part", "set"]);

/** One for each letter. */
export const MAX_SET_PARTS = 26;

/** 1 for part A. */
const PartSeq = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(MAX_SET_PARTS),
);

const PerSet = Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(10_000));

export const partLetter = (seq: number): string => String.fromCharCode(64 + seq);

const SetPartPrice = Schema.Struct({
  quantity: NonNegative,
  /** Null for staff without `prices.view`. */
  unitPrice: Schema.NullOr(Schema.Number),
});

export const QuoteSetPart = Schema.Struct({
  seq: PartSeq,
  quoteNo: PositiveInt,
  reference: Schema.String,
  quoteType: Schema.String,
  title: Schema.String,
  description: Schema.String,
  status: Schema.Literals(["draft", "sent", "won", "lost"]),
  /** Those not left off the customer's copy, smallest quantity first. */
  prices: Schema.Array(SetPartPrice),
  perSet: PerSet,
  /** The `seq` of the part whose price includes it; null when it has its own price. */
  includedIn: Schema.NullOr(PartSeq),
  /** The item it became, for a kit of the parts. */
  specNo: Schema.NullOr(ItemNo),
});
export type QuoteSetPart = typeof QuoteSetPart.Type;

export class QuoteSet extends Schema.Class<QuoteSet>("QuoteSet")({
  id: RowId,
  /** Blank prints the parts alone. */
  name: Schema.String,
  priceBy: QuotePriceBy,
  parts: Schema.Array(QuoteSetPart),
}) {}

export const SaveQuoteSetInput = Schema.Struct({
  /** Left out to make a set. */
  id: Schema.optionalKey(RowId),
  name: Schema.String.check(Schema.isMaxLength(200)),
  priceBy: QuotePriceBy,
  /** In order: the first is A. */
  parts: Schema.Array(
    Schema.Struct({
      quoteNo: PositiveInt,
      perSet: PerSet,
      /** The place in this list, from 1, of the part whose price includes it. */
      includedIn: Schema.NullOr(PartSeq),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SET_PARTS)),
});
export type SaveQuoteSetInput = typeof SaveQuoteSetInput.Type;

/** null when they can be. */
export const setPartsProblem = (
  parts: ReadonlyArray<{ readonly quoteNo: number; readonly includedIn: number | null }>,
): string | null => {
  if (new Set(parts.map((p) => p.quoteNo)).size < parts.length) return "A quote is listed twice";
  for (const [i, p] of parts.entries()) {
    if (p.includedIn === null) continue;
    const letter = partLetter(i + 1);
    if (p.includedIn === i + 1) return `Part ${letter} can't be included in itself`;
    const into = parts[p.includedIn - 1];
    if (!into) return `Part ${letter} is included in a part that isn't there`;
    if (into.includedIn !== null) {
      return `Part ${letter} is included in part ${partLetter(p.includedIn)}, which is itself included in another: pick the one with its own price`;
    }
  }
  return null;
};

type PricedPart = Pick<QuoteSetPart, "seq" | "prices" | "perSet" | "includedIn">;

/** As unit prices are kept: to a tenth of a cent. */
const round3 = (v: number) => Math.round(Number((v * 1000).toPrecision(15))) / 1000;

/**
 * For one piece of a part that takes `per` a set, at the pieces `sets` sets take. null while a
 * price is not known; `missing` are the parts (by `seq`) with none at that quantity.
 */
const priceOf = (
  parts: ReadonlyArray<PricedPart>,
  sets: number,
  per = 1,
  own: number | null = 0,
): { readonly price: number | null; readonly missing: ReadonlyArray<number> } => {
  const missing: Array<number> = [];
  let sum = own;
  for (const p of parts) {
    const at = p.prices.find((b) => Math.abs(b.quantity - sets * p.perSet) < 0.005);
    if (at === undefined) missing.push(p.seq);
    const price = at?.unitPrice ?? null;
    sum = sum === null || price === null ? null : sum + price * (p.perSet / per);
  }
  return { price: sum === null ? null : round3(sum), missing };
};

/** Smallest first. */
const setCounts = (parts: ReadonlyArray<PricedPart>): ReadonlyArray<number> =>
  [
    ...new Set(
      parts.flatMap((p) =>
        p.prices.map((b) => b.quantity / p.perSet).filter((n) => n > 0 && Number.isInteger(n)),
      ),
    ),
  ].sort((a, b) => a - b);

interface SetPrice {
  readonly sets: number;
  /** One set, every part of it; null while a part has no price for this many. */
  readonly price: number | null;
  /** By `seq`. */
  readonly missing: ReadonlyArray<number>;
}

/**
 * For each number of sets some part is priced for. Nothing is guessed: a part with no price at that
 * quantity leaves the set without one, and is named.
 */
export const setPrices = (parts: ReadonlyArray<PricedPart>): ReadonlyArray<SetPrice> =>
  setCounts(parts).map((sets) => ({ sets, ...priceOf(parts, sets) }));

interface PartPrice {
  readonly quantity: number;
  /** With the parts included in it; null while one of those has no price. */
  readonly unitPrice: number | null;
  /** By `seq`. */
  readonly missing: ReadonlyArray<number>;
}

/**
 * At the same number of sets, each included part's price is shared over the pieces it goes with. A
 * part included in another has none of its own.
 */
export const partPrices = (
  parts: ReadonlyArray<PricedPart>,
  seq: number,
): ReadonlyArray<PartPrice> => {
  const part = parts.find((p) => p.seq === seq);
  if (!part || part.includedIn !== null) return [];
  const included = parts.filter((p) => p.includedIn === seq);
  return part.prices.map(({ quantity, unitPrice }) => {
    const { price, missing } = priceOf(included, quantity / part.perSet, part.perSet, unitPrice);
    return { quantity, missing, unitPrice: price };
  });
};

/** null when it can. */
export const setPriceProblem = (set: Pick<QuoteSet, "priceBy" | "parts">): string | null => {
  const names = (seqs: ReadonlyArray<number>) =>
    `part${seqs.length === 1 ? "" : "s"} ${seqs.map(partLetter).join(" and ")}`;
  if (set.priceBy === "set") {
    const prices = setPrices(set.parts);
    if (prices.some((p) => p.missing.length === 0)) return null;
    const best = prices.toSorted((a, b) => a.missing.length - b.missing.length)[0];
    return best === undefined
      ? "No part has a price that makes whole sets"
      : `No number of sets has a price for every part: for ${best.sets.toLocaleString("en")} sets, price ${names(best.missing)} at the pieces they take`;
  }
  for (const part of set.parts) {
    const bad = partPrices(set.parts, part.seq).find((p) => p.missing.length > 0);
    if (bad) {
      return `Part ${partLetter(part.seq)} at ${bad.quantity.toLocaleString("en")} includes ${names(bad.missing)}, which ${bad.missing.length === 1 ? "has" : "have"} no price for the pieces that go with it`;
    }
  }
  return null;
};

/**
 * A lost part is out of the set's prices and its copy; one included in it has its own price again.
 */
export const openParts = (parts: ReadonlyArray<QuoteSetPart>): ReadonlyArray<QuoteSetPart> => {
  const open = parts.filter((p) => p.status !== "lost");
  return open.map((p) =>
    p.includedIn === null || open.some((o) => o.seq === p.includedIn)
      ? p
      : { ...p, includedIn: null },
  );
};
