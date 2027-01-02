import * as Schema from "effect/Schema";
import { NonNegative, NonNegativeInt } from "./Common.ts";

/** In one booking or receipt. */
export const MAX_PALLETS = 200;

/**
 * One pallet when the item gives no pallet quantity. 1,000 at 300 a pallet is 300, 300, 300 and
 * 100.
 */
export const palletFill = (quantity: number, perPallet: number): ReadonlyArray<number> => {
  if (quantity <= 0) return [];
  if (perPallet <= 0) return [quantity];
  const full = Math.min(Math.floor(quantity / perPallet), MAX_PALLETS);
  const rest = Math.round((quantity - full * perPallet) * 100) / 100;
  return [...Array.from({ length: full }, () => perPallet), ...(rest > 0 ? [rest] : [])];
};

/**
 * When nobody says: `palletFill`, or one pallet when that is more than a receipt takes, which no
 * real delivery is.
 */
export const receiptPallets = (quantity: number, perPallet: number): ReadonlyArray<number> => {
  const fill = palletFill(quantity, perPallet);
  return fill.length > MAX_PALLETS ? [quantity] : fill;
};

/**
 * What a customer pays for a pallet (docs/quoting.md, "The pallet charge"), never inside the unit
 * price: null for no charge (nothing is said or billed), 0 for free. The item holds it: a quote
 * starts it, an order line keeps a copy from when it was entered, and each despatch's invoice bills
 * the pallets it really used.
 */
export const PalletPrice = Schema.NullOr(NonNegative);

/** "40 × 48", "48 × 48 heat treated"; blank says nothing. */
export const PalletSize = Schema.String.check(Schema.isMaxLength(40));

/** What a new quote charges until staff change it. */
export const STANDARD_PALLET = { size: "40 × 48", price: 12 } as const;

/** "Standard", "Oversize". */
export const PalletPriceOption = Schema.Struct({
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
  size: Schema.optionalKey(PalletSize),
  /** null until someone types it: only prices typed are offered on a quote. */
  price: PalletPrice,
  /** A new quote starts at this one. At most one is marked. */
  isDefault: Schema.Boolean,
});
export type PalletPriceOption = typeof PalletPriceOption.Type;

/** null while the default has no price. */
export const defaultPalletPrice = (options: ReadonlyArray<PalletPriceOption>): number | null =>
  options.find((o) => o.isDefault)?.price ?? null;

/** While the default has a price. */
export const defaultPalletSize = (options: ReadonlyArray<PalletPriceOption>): string => {
  const d = options.find((o) => o.isDefault);
  return d === undefined || d.price === null ? "" : (d.size ?? "").trim();
};

/**
 * Which items "Apply to items" (Setup › Quoting › Pallet prices) gives the default price: only
 * those with no pallet charge, or all of them, free ones and other prices included.
 */
export const ItemPalletChargeScope = Schema.Literals(["no_charge", "all"]);
export type ItemPalletChargeScope = typeof ItemPalletChargeScope.Type;

/**
 * An item counts once, by its versions that are not dead, in the first group one of them is in.
 * Archived items are left out.
 */
export const ItemPalletChargeCounts = Schema.Struct({
  /** The default's; null while it has none (nothing can be applied). */
  price: PalletPrice,
  size: Schema.String,
  /** Items with a version that has no pallet charge. */
  noCharge: NonNegativeInt,
  /** Free or at another price, and no version without a charge. */
  other: NonNegativeInt,
  /** Already at the default price. */
  standard: NonNegativeInt,
});
export type ItemPalletChargeCounts = typeof ItemPalletChargeCounts.Type;

export const AppliedItemPalletCharge = Schema.Struct({
  price: NonNegative,
  items: NonNegativeInt,
  /** An item can have several. */
  versions: NonNegativeInt,
});
export type AppliedItemPalletCharge = typeof AppliedItemPalletCharge.Type;

/** null when the quantity per pallet is not known. */
export const palletsFor = (quantity: number, perPallet: number | null): number | null =>
  perPallet !== null && perPallet > 0 && quantity > 0
    ? Math.ceil(quantity / perPallet - 1e-9)
    : null;

export const palletTotal = (pallets: number, price: number): number =>
  Math.round(pallets * price * 100) / 100;

interface PalletEstimate {
  readonly price: number;
  /** Null when the item has no quantity per pallet: only the price is known. */
  readonly pallets: number | null;
  readonly total: number | null;
}

/**
 * For the order and its acknowledgement. Null with no pallet charge, for free pallets, and for a
 * line made without invoicing (`works_only`).
 */
export const palletEstimate = (line: {
  readonly quantity: number;
  readonly palletPrice: number | null;
  readonly palletQty: number | null;
  readonly orderType?: string;
}): PalletEstimate | null => {
  if (line.palletPrice === null || line.palletPrice <= 0 || line.orderType === "works_only") {
    return null;
  }
  const pallets = palletsFor(line.quantity, line.palletQty);
  return {
    price: line.palletPrice,
    pallets,
    total: pallets === null ? null : palletTotal(pallets, line.palletPrice),
  };
};

interface PalletCountLine {
  /** null when nobody typed any. */
  readonly palletCount: number | null;
  readonly stockPallets: ReadonlyArray<number>;
  /** null or 0 bills none (no charge, free, or a line that is not invoiced). */
  readonly price: number | null;
}

const sumOf = (counts: ReadonlyArray<number>) => counts.reduce((sum, n) => sum + n, 0);
const typedPallets = (lines: ReadonlyArray<Pick<PalletCountLine, "palletCount">>) =>
  sumOf(lines.map((l) => l.palletCount ?? 0));

/**
 * In the lines' order. A line's pallets are its typed count, else the stock pallets it came from.
 * What the BOL totals (`consignment`) has the last word: a lone line with no count takes what the
 * typed lines leave of it, and when the lines add up to more, some share a pallet, billed once at
 * the dearer line's price. With no consignment count, a stock pallet two lines were taken from
 * counts once.
 */
export const palletsToBill = (
  lines: ReadonlyArray<PalletCountLine>,
  consignment: number | null,
): ReadonlyArray<number> => {
  const typed = typedPallets(lines);
  const untyped = lines.filter((l) => l.palletCount === null);
  const counts = lines.map((l) => {
    if (l.palletCount !== null) return l.palletCount;
    if (consignment !== null && untyped.length === 1) return Math.max(0, consignment - typed);
    return new Set(l.stockPallets).size;
  });
  const limit = consignment ?? typed + new Set(untyped.flatMap((l) => [...l.stockPallets])).size;
  let over = sumOf(counts) - limit;
  // Cheapest first, so a shared pallet is billed at the dearer price.
  const cheapest = lines
    .map((l, i) => ({ i, price: l.price ?? 0 }))
    .sort((a, b) => a.price - b.price || b.i - a.i);
  for (const { i } of cheapest) {
    if (over <= 0) break;
    const off = Math.min(over, counts[i]!);
    counts[i] = counts[i]! - off;
    over -= off;
  }
  return lines.map((l, i) => ((l.price ?? 0) > 0 ? counts[i]! : 0));
};

export interface LinePallets {
  /** Null when only the whole load's count is known, not how the lines share it. */
  readonly count: number | null;
  /** Counted on another line because the two share them. */
  readonly shared: number;
}

/**
 * In the lines' order, so that the column the customer signs for adds up to the pallets the BOL
 * totals (`consignment`; null: the stock pallets, each once). Counted as `palletsToBill` does,
 * except that one several lines came from is the first's, and when the lines make more than the
 * total the last give theirs up. When they make fewer, the lines nobody counted say nothing.
 */
export const palletsOnLines = (
  lines: ReadonlyArray<Omit<PalletCountLine, "price">>,
  consignment: number | null,
): ReadonlyArray<LinePallets> => {
  const typed = typedPallets(lines);
  const alone = lines.filter((l) => l.palletCount === null).length === 1;
  const seen = new Set<number>();
  const counts = lines.map((l) => {
    if (l.palletCount !== null) return { count: l.palletCount, shared: 0 };
    if (consignment !== null && alone)
      return { count: Math.max(0, consignment - typed), shared: 0 };
    const own = [...new Set(l.stockPallets)];
    const first = own.filter((id) => !seen.has(id));
    for (const id of first) seen.add(id);
    return { count: first.length, shared: own.length - first.length };
  });
  let over = consignment === null ? 0 : sumOf(counts.map((l) => l.count)) - consignment;
  if (over < 0) {
    return counts.map((l, i) => (lines[i]!.palletCount === null ? { count: null, shared: 0 } : l));
  }
  for (let i = counts.length - 1; i >= 0 && over > 0; i--) {
    const off = Math.min(over, counts[i]!.count);
    counts[i] = { count: counts[i]!.count - off, shared: counts[i]!.shared + off };
    over -= off;
  }
  return counts;
};
