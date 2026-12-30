import * as Schema from "effect/Schema";
import { NonNegative, PositiveInt, RowId } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";

/**
 * A multi-part quote: quotes for one customer that are sold together, each a part with a letter
 * (A, B, C ...), its own prices and how many of it one set takes. A part can be included in
 * another part's price.
 */

/** What the customer is quoted: a price for each part, or one price for a whole set. */
export const QuotePriceBy = Schema.Literals(["part", "set"]);
export type QuotePriceBy = typeof QuotePriceBy.Type;

/** The most parts a multi-part quote has: one for each letter. */
export const MAX_SET_PARTS = 26;

/** Its place in the set, 1 for part A. */
export const PartSeq = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(MAX_SET_PARTS),
);

const PerSet = Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(10_000));

/** Part 1 is A. */
export const partLetter = (seq: number): string => String.fromCharCode(64 + seq);

/** A price of a part that goes to the customer. */
export const SetPartPrice = Schema.Struct({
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
  /** Its prices not left off the customer's copy, smallest quantity first. */
  prices: Schema.Array(SetPartPrice),
  /** How many of it one set takes. */
  perSet: PerSet,
  /** The part whose price includes it (that part's `seq`); null when it has its own price. */
  includedIn: Schema.NullOr(PartSeq),
  /** The item it became, for a kit of the parts. */
  specNo: Schema.NullOr(ItemNo),
});
export type QuoteSetPart = typeof QuoteSetPart.Type;

export class QuoteSet extends Schema.Class<QuoteSet>("QuoteSet")({
  id: RowId,
  /** What the customer calls the set; blank prints the parts alone. */
  name: Schema.String,
  priceBy: QuotePriceBy,
  parts: Schema.Array(QuoteSetPart),
}) {}

export const SaveQuoteSetInput = Schema.Struct({
  /** The set to change; left out to make one. */
  id: Schema.optionalKey(RowId),
  name: Schema.String.check(Schema.isMaxLength(200)),
  priceBy: QuotePriceBy,
  /** Every part in order: the first is A. */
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

/** Why the parts can't be a set as listed; null when they can. */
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

const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
/** Undefined when it has no price at that quantity, null when it may not be shown. */
const priceAt = (part: PricedPart, quantity: number): number | null | undefined =>
  part.prices.find((p) => near(p.quantity, quantity))?.unitPrice;
/** As unit prices are kept: to a tenth of a cent. */
const round3 = (v: number) => Math.round(Number((v * 1000).toPrecision(15))) / 1000;

/** What `each` prices come to, each times its number; null while one is not known. */
const total = (
  each: ReadonlyArray<{ readonly price: number | null | undefined; readonly times: number }>,
): number | null =>
  each.some((e) => e.price === undefined || e.price === null)
    ? null
    : round3(each.reduce((sum, e) => sum + (e.price ?? 0) * e.times, 0));

/** Every number of sets some part has a price for, smallest first. */
const setCounts = (parts: ReadonlyArray<PricedPart>): ReadonlyArray<number> =>
  [
    ...new Set(
      parts.flatMap((p) =>
        p.prices.map((b) => b.quantity / p.perSet).filter((n) => n > 0 && Number.isInteger(n)),
      ),
    ),
  ].sort((a, b) => a - b);

export interface SetPrice {
  /** How many sets. */
  readonly sets: number;
  /** One set, every part of it; null while a part has no price for this many. */
  readonly price: number | null;
  /** Parts (by `seq`) with no price for the pieces this many sets take. */
  readonly missing: ReadonlyArray<number>;
}

/**
 * The price of a whole set, for each number of sets some part is priced for: each part's price
 * at the pieces that many sets take, times how many go in one. Nothing is guessed: a part with
 * no price at that quantity leaves the set without one, and is named.
 */
export const setPrices = (parts: ReadonlyArray<PricedPart>): ReadonlyArray<SetPrice> =>
  setCounts(parts).map((sets) => {
    const each = parts.map((p) => ({
      seq: p.seq,
      times: p.perSet,
      price: priceAt(p, sets * p.perSet),
    }));
    return {
      sets,
      missing: each.filter((e) => e.price === undefined).map((e) => e.seq),
      price: total(each),
    };
  });

export interface PartPrice {
  readonly quantity: number;
  /** Per piece, with the parts included in it; null while one of those has no price. */
  readonly unitPrice: number | null;
  /** Included parts (by `seq`) with no price for the pieces this quantity goes with. */
  readonly missing: ReadonlyArray<number>;
}

/**
 * A part's prices with the parts included in it: at the same number of sets, each included
 * part's price is shared over the pieces it goes with. A part included in another has none of
 * its own.
 */
export const partPrices = (
  parts: ReadonlyArray<PricedPart>,
  seq: number,
): ReadonlyArray<PartPrice> => {
  const part = parts.find((p) => p.seq === seq);
  if (!part || part.includedIn !== null) return [];
  const included = parts.filter((p) => p.includedIn === seq);
  return part.prices.map(({ quantity, unitPrice }) => {
    const sets = quantity / part.perSet;
    const extra = included.map((p) => ({
      seq: p.seq,
      price: priceAt(p, sets * p.perSet),
      times: p.perSet / part.perSet,
    }));
    return {
      quantity,
      missing: extra.filter((e) => e.price === undefined).map((e) => e.seq),
      unitPrice: total([{ price: unitPrice, times: 1 }, ...extra]),
    };
  });
};

/**
 * Why the set can't go to the customer: a part or a set price that can't be worked out. Null
 * when it can.
 */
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
 * The parts still offered: a lost one is out of the set's prices and its copy. A part included
 * in one that was lost has its own price again.
 */
export const openParts = (parts: ReadonlyArray<QuoteSetPart>): ReadonlyArray<QuoteSetPart> => {
  const open = parts.filter((p) => p.status !== "lost");
  return open.map((p) =>
    p.includedIn === null || open.some((o) => o.seq === p.includedIn)
      ? p
      : { ...p, includedIn: null },
  );
};
