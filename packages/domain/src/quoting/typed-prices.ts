import { calcUnitPriceOf, intText, overrideKey, round, unitPriceText } from "./common.ts";
import type { CalcColumn } from "./types.ts";

/**
 * A typed price never changes by itself, so when the size, board or quantity changes after it
 * the quote has to say so (docs/quoting.md, "Typed prices that went stale"). Beside each typed
 * price ("1000") the quote keeps, by the same quantity:
 *
 * - `worked:1000`: the price the quote worked out when it was typed;
 * - `for:1000`: the quantity it was typed for, once the row's quantity was typed over;
 * - `sent:1000`: 1 when nobody typed it here: a requote took it from the version before;
 * - `held:s20000:…`: a sq ft bracket's marks while it has no quantity (`withBracketPrices`).
 *
 * The editor writes the marks and the server fills in any that are missing.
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

/** By quantity: what an approval covers, without the marks beside them. */
export const typedPrices = (overrides: PriceOverrides): Record<string, number> =>
  Object.fromEntries(
    Object.entries(overrides).filter(
      ([k]) => !["worked:", "for:", "sent:", "held:"].some((mark) => k.startsWith(mark)),
    ),
  );

export interface TypedPrice {
  readonly price: number;
  /** null on one from before quotes kept it. */
  readonly workedAt: number | null;
  /** When that is not this one. */
  readonly typedFor: number | null;
  /** By a requote. */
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

/** What the quote works out today, as the mark of a price typed now. */
const workedMark = (column: CalcColumn): Record<string, number> => {
  const worked = calcUnitPriceOf(column);
  return worked > 0 ? { [workedKey(overrideKey(column))]: worked } : {};
};

/** Prices each are to 3 decimals, so less than half of one is rounding. */
export const isStalePrice = (typed: TypedPrice, calcUnitPrice: number | null): boolean =>
  typed.typedFor !== null ||
  (typed.workedAt !== null &&
    calcUnitPrice !== null &&
    Math.abs(typed.workedAt - calcUnitPrice) > 0.0006);

/** null puts the calculated price back. */
export const withTypedPrice = (
  overrides: PriceOverrides,
  column: CalcColumn,
  price: number | null,
): Record<string, number> => {
  const key = overrideKey(column);
  const rest = without(overrides, key, workedKey(key), forKey(key), sentKey(key));
  return price === null ? rest : { ...rest, [key]: price, ...workedMark(column) };
};

/** The typed price stays, against what the quote works out today. */
export const withPriceKept = (
  overrides: PriceOverrides,
  column: CalcColumn,
): Record<string, number> => {
  const key = overrideKey(column);
  return overrides[key] === undefined
    ? { ...overrides }
    : { ...without(overrides, forKey(key), workedKey(key)), ...workedMark(column) };
};

/** To put back or move as its quantity is typed. */
export const priceMarksAt = (overrides: PriceOverrides, quantity: number): PriceOverrides => {
  const key = overrideKey({ qty: quantity });
  return Object.fromEntries(
    [key, workedKey(key), forKey(key), sentKey(key), totalKey(key)].flatMap((k) =>
      overrides[k] === undefined ? [] : [[k, overrides[k]]],
    ),
  );
};

export const withoutPriceAt = (
  overrides: PriceOverrides,
  quantity: number,
): Record<string, number> => without(overrides, ...Object.keys(priceMarksAt(overrides, quantity)));

/**
 * `marks` is `priceMarksAt` the quantity `from`. It says which quantity it was typed for, until it
 * is back at that one.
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
 * A bracket's quantity moves with the size of the box, and its typed price would be lost with it. A
 * bracket with no quantity while a size is being typed keeps its price under its own key.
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

/** Live, stored or redacted. */
export interface CautionBreak {
  readonly quantity: number;
  readonly unitPrice: number | null;
  readonly unitCost?: number | null;
  readonly calcUnitPrice: number | null;
  readonly priceOverride: boolean;
  readonly marginPct?: number | null;
}

/** To the quote's next version, against what they were then. */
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
 * Fills in missing marks: what the quote worked out when last saved for a price it already had, and
 * what it works out now for a new one.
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
 * Its margin then says nothing. Without the cost (staff who don't see it) a margin of 100% is the
 * same thing.
 */
export const hasNoCost = (b: Pick<CautionBreak, "unitPrice" | "unitCost" | "marginPct">) =>
  b.unitPrice !== null &&
  b.unitPrice > 0 &&
  (b.unitCost == null ? b.marginPct != null && b.marginPct >= 100 : b.unitCost <= 0);

/** Something to look at before prices go anywhere. Nothing is refused for one. */
export interface PriceCaution {
  readonly kind: "stale" | "lower" | "dearer" | "no_cost";
  readonly quantities: ReadonlyArray<number>;
  readonly message: string;
}

/** The version the customer already has. */
export interface EarlierPrices {
  readonly reference: string;
  readonly prices: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
}

/** null when that quantity was not quoted. */
export const earlierPriceAt = (
  earlier: EarlierPrices | null | undefined,
  quantity: number,
): number | null =>
  earlier?.prices.find((p) => overrideKey({ qty: p.quantity }) === overrideKey({ qty: quantity }))
    ?.unitPrice ?? null;

/** "8.3% less" or "4% more"; null when it is the same to 3 decimals. */
export const changeFrom = (earlier: number, now: number): string | null => {
  if (round(earlier, 3) === round(now, 3) || !(earlier > 0)) return null;
  const pct = Math.abs(((now - earlier) / earlier) * 100);
  const text = pct < 0.1 ? "under 0.1" : String(round(pct, 1));
  return `${text}% ${now < earlier ? "less" : "more"}`;
};

/** `earlier` is the version the customer has. */
export const priceCautions = (
  all: ReadonlyArray<CautionBreak>,
  overrides: PriceOverrides,
  earlier: EarlierPrices | null = null,
): ReadonlyArray<PriceCaution> => {
  const breaks = all
    .filter(
      (b): b is CautionBreak & { readonly unitPrice: number } =>
        b.quantity > 0 && b.unitPrice !== null && b.unitPrice > 0,
    )
    .sort((a, b) => a.quantity - b.quantity);
  const at = (b: (typeof breaks)[number]) =>
    `${intText(b.quantity)} at ${unitPriceText(b.unitPrice)}`;
  const out: Array<PriceCaution> = [];
  const add = (
    kind: PriceCaution["kind"],
    found: ReadonlyArray<{ readonly b: CautionBreak; readonly text: string }>,
    message: (texts: ReadonlyArray<string>) => string,
  ) => {
    if (found.length === 0) return;
    const quantities = found.map(({ b }) => b.quantity);
    out.push({ kind, quantities, message: message(found.map(({ text }) => text)) });
  };

  const stale = breaks.flatMap((b) => {
    const typed = b.priceOverride ? typedPriceAt(overrides, b.quantity) : null;
    if (typed === null || !isStalePrice(typed, b.calcUnitPrice)) return [];
    const now =
      b.calcUnitPrice === null ? "" : `, now works out at ${unitPriceText(b.calcUnitPrice)}`;
    const typedFor = typed.typedFor === null ? "" : ` (typed for ${intText(typed.typedFor)})`;
    return [{ b, text: `${at(b)}${now}${typedFor}` }];
  });
  add("stale", stale, (texts) =>
    texts.length === 1
      ? `The quote changed after this price was set, and it is still the old one: ${texts[0]}.`
      : `The quote changed after these prices were set, and they are still the old ones: ${texts.join("; ")}.`,
  );

  const lower = breaks.flatMap((b) => {
    const was = earlierPriceAt(earlier, b.quantity);
    return was !== null && round(b.unitPrice, 3) < round(was, 3)
      ? [{ b, text: `${at(b)}, was ${unitPriceText(was)} (${changeFrom(was, b.unitPrice)})` }]
      : [];
  });
  add(
    "lower",
    lower,
    (texts) =>
      `Lower than quote ${earlier?.reference}, which the customer has: ${texts.join("; ")}.`,
  );

  const dearer = breaks.flatMap((b) => {
    const less = breaks
      .filter((s) => s.quantity < b.quantity)
      .sort((x, y) => x.unitPrice - y.unitPrice)[0];
    return less !== undefined && round(b.unitPrice, 3) > round(less.unitPrice, 3)
      ? [{ b, text: `${at(b)} against ${at(less)}` }]
      : [];
  });
  add(
    "dearer",
    dearer,
    (texts) => `A bigger quantity costs more each than a smaller one: ${texts.join("; ")}.`,
  );

  add(
    "no_cost",
    breaks.filter(hasNoCost).map((b) => ({ b, text: intText(b.quantity) })),
    (texts) =>
      `No cost is worked out at ${texts.join(", ")}, so the margin is unknown. Add the board, labour or bought-in cost.`,
  );
  return out;
};
