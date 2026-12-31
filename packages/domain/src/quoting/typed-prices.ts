import { calcUnitPriceOf, intText, overrideKey, round, unitPriceText } from "./common.ts";
import type { CalcColumn } from "./types.ts";

/**
 * Typed prices and what they were typed against (docs/quoting.md, "Typed prices that went
 * stale"). A typed price never changes by itself, so when the size, board or quantity changes
 * after it the quote has to say so. Beside each typed price ("1000") the quote's manual prices
 * keep, by the same quantity:
 *
 * - `worked:1000`: the price the quote worked out when it was typed;
 * - `for:1000`: the quantity it was typed for, once the row's quantity was typed over;
 * - `sent:1000`: 1 when nobody typed it here: a requote took it from the version before;
 * - `held:s20000:…`: a sq ft bracket's marks while it has no quantity (`withBracketPrices`).
 *
 * Pure functions; the editor writes the marks and the server fills in any that are missing.
 */

export type PriceOverrides = Readonly<Record<string, number>>;

const workedKey = (key: string) => `worked:${key}`;
const forKey = (key: string) => `for:${key}`;
const sentKey = (key: string) => `sent:${key}`;
const totalKey = (key: string) => `total:${key}`;

const valid = (v: number | undefined): v is number =>
  v !== undefined && Number.isFinite(v) && v > 0;

const without = (overrides: PriceOverrides, ...keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(overrides).filter(([k]) => !keys.includes(k)));

/** The typed prices alone, by quantity: what an approval covers, without the marks beside them. */
export const typedPrices = (overrides: PriceOverrides): Record<string, number> =>
  Object.fromEntries(
    Object.entries(overrides).filter(
      ([k]) => !["worked:", "for:", "sent:", "held:"].some((mark) => k.startsWith(mark)),
    ),
  );

/** What is known of the typed price at a quantity; null when none is typed. */
export interface TypedPrice {
  readonly price: number;
  /** The worked-out price when it was typed; null on one from before quotes kept it. */
  readonly workedAt: number | null;
  /** The quantity it was typed for, when that is not this one. */
  readonly typedFor: number | null;
  /** Carried over by a requote, not typed on this quote. */
  readonly carried: boolean;
}

export const typedPriceAt = (overrides: PriceOverrides, quantity: number): TypedPrice | null => {
  const key = overrideKey({ qty: quantity });
  const price = overrides[key];
  if (!valid(price)) return null;
  const typedFor = overrides[forKey(key)];
  return {
    price,
    workedAt: overrides[workedKey(key)] ?? null,
    typedFor: valid(typedFor) ? typedFor : null,
    carried: overrides[sentKey(key)] !== undefined,
  };
};

/**
 * Whether something the price depends on has changed since it was typed. Prices each are to 3
 * decimals, so less than half of one is rounding.
 */
export const isStalePrice = (typed: TypedPrice, calcUnitPrice: number | null): boolean =>
  typed.typedFor !== null ||
  (typed.workedAt !== null &&
    calcUnitPrice !== null &&
    Math.abs(typed.workedAt - calcUnitPrice) > 0.0006);

/** `price` typed for a column now, or the calculated price again (null). */
export const withTypedPrice = (
  overrides: PriceOverrides,
  column: CalcColumn,
  price: number | null,
): Record<string, number> => {
  const key = overrideKey(column);
  const rest = without(overrides, key, workedKey(key), forKey(key), sentKey(key));
  const worked = calcUnitPriceOf(column);
  return price === null
    ? rest
    : { ...rest, [key]: price, ...(worked > 0 ? { [workedKey(key)]: worked } : {}) };
};

/** The typed price at a column kept as it is, against what the quote works out today. */
export const withPriceKept = (
  overrides: PriceOverrides,
  column: CalcColumn,
): Record<string, number> => {
  const key = overrideKey(column);
  const worked = calcUnitPriceOf(column);
  return overrides[key] === undefined
    ? { ...overrides }
    : {
        ...without(overrides, forKey(key), workedKey(key)),
        ...(worked > 0 ? { [workedKey(key)]: worked } : {}),
      };
};

/** Every mark of the typed price at `quantity`, to put back or move as its quantity is typed. */
export const priceMarksAt = (overrides: PriceOverrides, quantity: number): PriceOverrides => {
  const key = overrideKey({ qty: quantity });
  return Object.fromEntries(
    [key, workedKey(key), forKey(key), sentKey(key), totalKey(key)].flatMap((k) =>
      overrides[k] === undefined ? [] : [[k, overrides[k]]],
    ),
  );
};

/** The typed price at `quantity` taken off, marks and all. */
export const withoutPriceAt = (
  overrides: PriceOverrides,
  quantity: number,
): Record<string, number> => without(overrides, ...Object.keys(priceMarksAt(overrides, quantity)));

/**
 * The typed price in `marks` (`priceMarksAt` its quantity `from`) put at `to`. It stays the price
 * that was typed and says which quantity it was for, until it is back at that one.
 */
export const withPriceMoved = (
  overrides: PriceOverrides,
  marks: PriceOverrides,
  from: number,
  to: number,
): Record<string, number> => {
  const typed = typedPriceAt(marks, from);
  if (typed === null) return { ...overrides };
  const rest = withoutPriceAt(overrides, to);
  if (overrideKey({ qty: from }) === overrideKey({ qty: to })) return { ...rest, ...marks };
  const key = overrideKey({ qty: to });
  const typedFor = typed.typedFor ?? round(from, 2);
  return {
    ...rest,
    [key]: typed.price,
    ...(typed.workedAt === null ? {} : { [workedKey(key)]: typed.workedAt }),
    ...(overrideKey({ qty: typedFor }) === key ? {} : { [forKey(key)]: typedFor }),
    ...(typed.carried ? { [sentKey(key)]: 1 } : {}),
  };
};

/**
 * The typed prices of sq ft brackets following their brackets: a bracket's quantity moves with
 * the size of the box, and its price would be lost with it. A bracket with no quantity while a
 * size is being typed keeps its price under its own key until it has one again.
 */
export const withBracketPrices = (
  overrides: PriceOverrides,
  before: ReadonlyArray<Pick<CalcColumn, "key" | "qty">>,
  after: ReadonlyArray<Pick<CalcColumn, "key" | "qty">>,
): PriceOverrides => {
  const heldKey = (column: string) => `held:${column}:`;
  let out: Record<string, number> = { ...overrides };
  const moving = before.flatMap((was) => {
    const marks = was.qty > 0 ? priceMarksAt(overrides, was.qty) : {};
    const now = after.find((c) => c.key === was.key);
    if (Object.keys(marks).length === 0 || now === undefined || now.qty === was.qty) return [];
    return [{ marks, from: was.qty, now }];
  });
  for (const { from } of moving) out = withoutPriceAt(out, from);
  for (const { marks, from, now } of moving) {
    if (now.qty > 0) out = withPriceMoved(out, marks, from, now.qty);
    else {
      out[`${heldKey(now.key)}qty`] = from;
      for (const [k, v] of Object.entries(marks)) out[heldKey(now.key) + k] = v;
    }
  }
  for (const now of after) {
    const held = heldKey(now.key);
    const from = out[`${held}qty`];
    if (!(now.qty > 0) || from === undefined) continue;
    const kept = Object.entries(out).filter(([k]) => k.startsWith(held));
    out = withPriceMoved(
      without(out, ...kept.map(([k]) => k)),
      Object.fromEntries(
        kept.flatMap(([k, v]) => (k === `${held}qty` ? [] : [[k.slice(held.length), v]])),
      ),
      from,
      now.qty,
    );
  }
  return out;
};

/** A break as the marks and the cautions read it: a live one, a stored one or a redacted one. */
export interface CautionBreak {
  readonly quantity: number;
  readonly unitPrice: number | null;
  readonly unitCost?: number | null;
  readonly calcUnitPrice: number | null;
  readonly priceOverride: boolean;
  readonly marginPct?: number | null;
}

/** The prices of a quote's breaks carried to its next version, against what they were then. */
export const carriedPrices = (
  prices: PriceOverrides,
  breaks: ReadonlyArray<CautionBreak>,
): Record<string, number> => {
  const out: Record<string, number> = { ...prices };
  for (const b of breaks) {
    const key = overrideKey({ qty: b.quantity });
    if (!valid(prices[key])) continue;
    out[sentKey(key)] = 1;
    if (b.calcUnitPrice !== null && b.calcUnitPrice > 0) out[workedKey(key)] = b.calcUnitPrice;
  }
  return out;
};

/**
 * `overrides` with what each typed price was typed against, where that is missing: what the quote
 * worked out when it was last saved for a price it already had, and what it works out now for a
 * new one.
 */
export const withWorkedPrices = (
  overrides: PriceOverrides,
  now: ReadonlyArray<CautionBreak>,
  last: { readonly overrides: PriceOverrides; readonly breaks: ReadonlyArray<CautionBreak> } | null,
): Record<string, number> => {
  const out: Record<string, number> = { ...overrides };
  for (const b of now) {
    const key = overrideKey({ qty: b.quantity });
    if (!valid(overrides[key]) || overrides[workedKey(key)] !== undefined) continue;
    const before =
      last?.overrides[key] === overrides[key]
        ? last?.breaks.find((x) => overrideKey({ qty: x.quantity }) === key)
        : undefined;
    const worked = before?.calcUnitPrice ?? b.calcUnitPrice;
    if (worked !== null && worked > 0) out[workedKey(key)] = worked;
  }
  return out;
};

/**
 * Whether a price has no cost behind it, so its margin says nothing. Without the cost (staff who
 * don't see it) a margin of 100% is the same thing.
 */
export const hasNoCost = (b: Pick<CautionBreak, "unitPrice" | "unitCost" | "marginPct">) =>
  b.unitPrice !== null &&
  b.unitPrice > 0 &&
  (b.unitCost == null ? b.marginPct != null && b.marginPct >= 100 : b.unitCost <= 0);

/** Something to look at before a quote's prices go anywhere. Nothing is refused for one. */
export interface PriceCaution {
  readonly kind: "stale" | "lower" | "dearer" | "no_cost";
  readonly quantities: ReadonlyArray<number>;
  readonly message: string;
}

/** The version of a quote the customer already has, and the prices it gave them. */
export interface EarlierPrices {
  readonly reference: string;
  readonly prices: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
}

/** What the customer was quoted before at the same quantity; null when it was not quoted. */
export const earlierPriceAt = (
  earlier: EarlierPrices | null | undefined,
  quantity: number,
): number | null =>
  earlier?.prices.find((p) => overrideKey({ qty: p.quantity }) === overrideKey({ qty: quantity }))
    ?.unitPrice ?? null;

/** "8.3% less" or "4% more" against an earlier price; null when it is the same to 3 decimals. */
export const changeFrom = (earlier: number, now: number): string | null => {
  if (round(earlier, 3) === round(now, 3) || !(earlier > 0)) return null;
  const pct = Math.abs(((now - earlier) / earlier) * 100);
  const text = pct < 0.1 ? "under 0.1" : String(round(pct, 1));
  return `${text}% ${now < earlier ? "less" : "more"}`;
};

const listed = (quantities: ReadonlyArray<number>) => quantities.map(intText).join(", ");

/**
 * What is odd about a quote's prices: typed prices older than the job they price, prices lower
 * than the version the customer has (`earlier`), a bigger quantity that costs more each than a
 * smaller one, and prices with no cost behind them.
 */
export const priceCautions = (
  all: ReadonlyArray<CautionBreak>,
  overrides: PriceOverrides,
  earlier: EarlierPrices | null = null,
): ReadonlyArray<PriceCaution> => {
  const breaks = all
    .filter((b) => b.quantity > 0 && b.unitPrice !== null && b.unitPrice > 0)
    .sort((a, b) => a.quantity - b.quantity);
  const out: Array<PriceCaution> = [];

  const stale = breaks.flatMap((b) => {
    const typed = b.priceOverride ? typedPriceAt(overrides, b.quantity) : null;
    return typed !== null && isStalePrice(typed, b.calcUnitPrice) ? [{ b, typed }] : [];
  });
  if (stale.length > 0) {
    const one = stale.length === 1;
    const how = stale.map(({ b, typed }) => {
      const at = `${intText(b.quantity)} at ${unitPriceText(b.unitPrice ?? 0)}`;
      const now =
        b.calcUnitPrice === null ? "" : `, now works out at ${unitPriceText(b.calcUnitPrice)}`;
      return typed.typedFor === null
        ? `${at}${now}`
        : `${at}${now} (typed for ${intText(typed.typedFor)})`;
    });
    out.push({
      kind: "stale",
      quantities: stale.map(({ b }) => b.quantity),
      message: `The quote changed after ${one ? "this price was" : "these prices were"} set, and ${one ? "it is" : "they are"} still the old ${one ? "one" : "ones"}: ${how.join("; ")}.`,
    });
  }

  const lower = breaks.flatMap((b) => {
    const was = earlierPriceAt(earlier, b.quantity);
    const now = b.unitPrice ?? 0;
    return was !== null && round(now, 3) < round(was, 3) ? [{ b, was, now }] : [];
  });
  if (earlier !== null && lower.length > 0) {
    out.push({
      kind: "lower",
      quantities: lower.map(({ b }) => b.quantity),
      message: `Lower than quote ${earlier.reference}, which the customer has: ${lower
        .map(
          ({ b, was, now }) =>
            `${intText(b.quantity)} at ${unitPriceText(now)}, was ${unitPriceText(was)} (${changeFrom(was, now)})`,
        )
        .join("; ")}.`,
    });
  }

  const dearer = breaks.flatMap((b, i) => {
    const less = breaks
      .slice(0, i)
      .filter((s) => s.quantity < b.quantity)
      .reduce<CautionBreak | null>(
        (low, s) => (low === null || (s.unitPrice ?? 0) < (low.unitPrice ?? 0) ? s : low),
        null,
      );
    return less !== null && round(b.unitPrice ?? 0, 3) > round(less.unitPrice ?? 0, 3)
      ? [{ b, less }]
      : [];
  });
  if (dearer.length > 0) {
    out.push({
      kind: "dearer",
      quantities: dearer.map(({ b }) => b.quantity),
      message: `A bigger quantity costs more each than a smaller one: ${dearer
        .map(
          ({ b, less }) =>
            `${intText(b.quantity)} at ${unitPriceText(b.unitPrice ?? 0)} against ${intText(less.quantity)} at ${unitPriceText(less.unitPrice ?? 0)}`,
        )
        .join("; ")}.`,
    });
  }

  const free = breaks.filter(hasNoCost);
  if (free.length > 0) {
    out.push({
      kind: "no_cost",
      quantities: free.map((b) => b.quantity),
      message: `No cost is worked out at ${listed(free.map((b) => b.quantity))}, so the margin is unknown. Add the board, labour or bought-in cost.`,
    });
  }
  return out;
};
