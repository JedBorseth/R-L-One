import { inchesText, intText } from "../../common.ts";
import {
  bundlesIn,
  type PalletFacts,
  palletLoad,
  type Size2,
  truckLoad,
  wholeBundles,
} from "../../pallet.ts";
import { r3 } from "../shared.ts";

/**
 * Partitions on a pallet (Trello card 56): shipped assembled, bundled in multiples of 5.
 *
 * An assembled partition collapses flat: its short pieces turn on their slots until they lie along
 * the long ones, and the long pieces slide past each other. Long piece k of `nL` sits k·W ÷ (nL +
 * 1) across and short piece j of `nS` sits j·L ÷ (nS + 1) along, so it is H wide and
 *
 *   long  = max(L + nL·W ÷ (nL + 1), W + nS·L ÷ (nS + 1)) − min(W ÷ (nL + 1), L ÷ (nS + 1))
 *   thick = (nL + nS) × boards per piece × caliper
 *
 * All the pieces overlap in the middle, so it is one board a piece thick; `boardsPerPiece`
 * (Quoting rates) allows for air between them. A pad ships flat.
 */

/** A multiple of 5, at least 5. */
export const partitionBundleQty = (v: unknown, fallback = 15): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.max(5, Math.round(n / 5) * 5);
};

interface CollapsedPartition extends Size2 {
  /** Inches of stack per partition. */
  readonly thickness: number;
}

/** H × the collapsed length, and its thickness (above). */
export const collapsedPartition = (g: {
  readonly L: number;
  readonly W: number;
  readonly H: number;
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
    l: r3(length),
    thickness: (nL + nS) * Math.max(0, g.boardsPerPiece) * Math.max(0, g.caliper),
  };
};

interface PartitionPalletRates {
  readonly pallet: Size2;
  readonly overhang: number;
  readonly maxHeight: number;
  readonly trailer: Size2;
  readonly palletsHigh: number;
}

export interface PartitionPallet {
  /**
   * Its layer pattern is of bundles: `perLayer` is partitions a layer (bundles × bundle qty) and
   * `thickness` a bundle's height.
   */
  readonly facts: PalletFacts;
  /** One partition as it ships: collapsed (assembled) or flat (a pad). */
  readonly shipped: CollapsedPartition;
  readonly bundleThickness: number;
  readonly bundlesPerLayer: number;
}

/** A typed quantity per pallet wins over the worked-out one, as on a box quote. */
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

/** "40 × 48 pallet · 6 bundles of 25 a layer · 8 layers · 1,200 per pallet". */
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
