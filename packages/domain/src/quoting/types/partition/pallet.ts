import { inchesText, intText } from "../../common.ts";
import {
  bundlesIn,
  type PalletFacts,
  palletLoad,
  type Size2,
  truckLoad,
  wholeBundles,
} from "../../pallet.ts";

/**
 * Partitions on a pallet (Trello card 56, December 2026): "We will almost always ship as an
 * assembled partition … they will always be bundled in 5, 10, 15, 20, 25 etc., so that will
 * also determine the collapsed thickness". Pure; the partition engine supplies the sizes and the
 * pallet rates (the box quotes' pallet, overhang, stack height and truck).
 *
 * An assembled partition collapses flat: its short pieces turn on their slots until they lie
 * along the long pieces, and the long pieces slide past each other. Long piece k of `nL` sits
 * k·W ÷ (nL + 1) across and short piece j of `nS` sits j·L ÷ (nS + 1) along, so once collapsed
 * long piece k runs from k·W ÷ (nL + 1) to that + L and short piece j from j·L ÷ (nS + 1) to
 * that + W. The collapsed partition is H wide (the pieces stand on edge, now lying flat) and as
 * long as all of them together:
 *
 *   collapsed length    = max(L + nL·W ÷ (nL + 1), W + nS·L ÷ (nS + 1)) − min(W ÷ (nL + 1), L ÷ (nS + 1))
 *   collapsed thickness = (nL + nS) × boards per piece × caliper
 *
 * Every piece lies on top of the others where they overlap (all of them, in the middle), so the
 * thickness is one board a piece; `boardsPerPiece` (Quoting rates) allows for air between them.
 * A pad ships flat: W × L, one board thick.
 *
 *   bundle            = bundle qty (a multiple of 5) collapsed partitions, bundle qty × thickness high
 *   bundles a layer   = the best layer pattern of the bundle's footprint, either way round (`palletLoad`)
 *   layers            = ⌊stack height ÷ bundle height⌋ (at least one)
 *   per pallet        = bundles a layer × layers × bundle qty
 */

/** Bundles are multiples of this many partitions. */
export const PARTITION_BUNDLE_STEP = 5;

/** A bundle quantity as staff use them: a multiple of 5, at least 5 (25 when not a number). */
export const partitionBundleQty = (v: unknown, fallback = 25): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.max(
    PARTITION_BUNDLE_STEP,
    Math.round(n / PARTITION_BUNDLE_STEP) * PARTITION_BUNDLE_STEP,
  );
};

export interface CollapsedPartition extends Size2 {
  /** Inches of stack per partition. */
  readonly thickness: number;
}

/** An assembled partition folded flat (see above): H × the collapsed length, and its thickness. */
export const collapsedPartition = (g: {
  readonly L: number;
  readonly W: number;
  readonly H: number;
  /** Long and short pieces a partition. */
  readonly long: number;
  readonly short: number;
  readonly caliper: number;
  readonly boardsPerPiece: number;
}): CollapsedPartition => {
  const { L, W, H } = g;
  const nL = Math.max(0, Math.round(g.long));
  const nS = Math.max(0, Math.round(g.short));
  if (!(L > 0 && W > 0 && H > 0) || nL + nS === 0) return { w: 0, l: 0, thickness: 0 };
  const startL = nL > 0 ? W / (nL + 1) : Number.POSITIVE_INFINITY;
  const startS = nS > 0 ? L / (nS + 1) : Number.POSITIVE_INFINITY;
  const endL = nL > 0 ? L + (nL * W) / (nL + 1) : 0;
  const endS = nS > 0 ? W + (nS * L) / (nS + 1) : 0;
  const length = Math.max(endL, endS) - Math.min(startL, startS);
  return {
    w: H,
    l: Math.round(length * 1000) / 1000,
    thickness: (nL + nS) * Math.max(0, g.boardsPerPiece) * Math.max(0, g.caliper),
  };
};

export interface PartitionPalletRates {
  readonly pallet: Size2;
  readonly overhang: number;
  /** Highest stack on the pallet, inches. */
  readonly maxHeight: number;
  readonly trailer: Size2;
  readonly palletsHigh: number;
}

/** The pallet for a partition quote: the facts every quote carries, and the bundles behind them. */
export interface PartitionPallet {
  /**
   * What the editor, the pallet charge and Convert read. Its layer pattern is of bundles: the
   * load's `perLayer` is partitions a layer (bundles a layer × bundle qty), its `thickness` a
   * bundle's height, so `perPallet` = `perLayer` × `layers` and `loadHeight` = `layers` × `thickness`.
   */
  readonly facts: PalletFacts;
  /** One partition as it ships: collapsed (assembled) or flat (a pad). */
  readonly shipped: CollapsedPartition;
  readonly bundleThickness: number;
  readonly bundlesPerLayer: number;
}

/**
 * Bundles of `bundleQty` pieces `shipped` on the pallet. A typed quantity per pallet wins over
 * the worked-out one, as on a box quote.
 */
export const partitionPallet = (
  shipped: CollapsedPartition,
  bundleQty: number,
  rates: PartitionPalletRates,
  typedPerPallet = 0,
): PartitionPallet => {
  const bq = partitionBundleQty(bundleQty);
  const bundleThickness = bq * shipped.thickness;
  const { rects: _rects, ...layer } = palletLoad(
    { w: shipped.w, l: shipped.l },
    {
      thickness: bundleThickness,
      maxHeight: rates.maxHeight,
      pallet: rates.pallet,
      overhang: rates.overhang,
    },
  );
  const load = {
    ...layer,
    perLayer: layer.perLayer * bq,
    perPallet: layer.perPallet * bq,
  };
  const truck = truckLoad(load.footprint, { trailer: rates.trailer, high: rates.palletsHigh });
  const worked = wholeBundles(load.perPallet, bq);
  const typed = typedPerPallet > 0;
  const perPallet = typed ? typedPerPallet : worked;
  return {
    facts: {
      piece: { w: shipped.w, l: shipped.l },
      folded: true,
      load,
      truck,
      typed,
      bundleQty: bq,
      worked,
      bundles: bundlesIn(perPallet, bq),
      perPallet,
      perTruck: truck.pallets * perPallet,
    },
    shipped,
    bundleThickness,
    bundlesPerLayer: layer.perLayer,
  };
};

/**
 * The conclusion, short: "40 × 48 pallet · 6 bundles of 25 a layer · 8 layers · 1,200 per
 * pallet", with "· 5 pallets" for a quantity. A typed quantity per pallet says so.
 */
export const partitionPalletText = (p: PartitionPallet, qty?: number): string => {
  const f = p.facts;
  const L = f.load;
  if (!(f.perPallet > 0)) return "—";
  const parts = [`${inchesText(L.pallet.w)} × ${inchesText(L.pallet.l)} pallet`];
  if (f.typed) parts.push(`${intText(f.perPallet)} per pallet (typed)`);
  else {
    parts.push(
      `${intText(p.bundlesPerLayer)} ${p.bundlesPerLayer === 1 ? "bundle" : "bundles"} of ${intText(f.bundleQty)} a layer`,
      `${intText(L.layers)} ${L.layers === 1 ? "layer" : "layers"}`,
      `${intText(f.perPallet)} per pallet`,
    );
  }
  if (qty !== undefined && qty > 0) {
    const pallets = Math.ceil(qty / f.perPallet - 1e-9);
    parts.push(`${intText(pallets)} ${pallets === 1 ? "pallet" : "pallets"}`);
  }
  return parts.join(" · ");
};
