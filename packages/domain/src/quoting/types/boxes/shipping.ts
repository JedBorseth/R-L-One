import { dimsText, intText, num } from "../../common.ts";
import {
  bundlesIn,
  type PalletFacts,
  palletLoad,
  type Size2,
  truckLoad,
  wholeBundles,
} from "../../pallet.ts";
import { allowanceOf, type Blank, blanksPerBox, hasJoint } from "./geometry.ts";
import type { BoxesInputs } from "./inputs.ts";
import type { BoxesRates } from "./rates.ts";
import { rollThicknessIn } from "./roll-stock.ts";

/** How a box quote ships (docs/quoting.md, "Pallets and trucks"). */

export interface ShippedPiece extends Size2 {
  /** Knocked down: a box with a manufacturer's joint. */
  readonly folded: boolean;
  /** Inches of stack per piece. */
  readonly thickness: number;
}

/**
 * A box with a manufacturer's joint is glued into a tube and folded flat on two opposite corner
 * scores: one length panel plus one width panel (the glue tab folds inside), two boards thick. A
 * formula blank with a tab has no panels: (blank length − tab) ÷ 2. Everything else ships flat at
 * the blank size.
 */
export const shippedPiece = (inp: BoxesInputs, blank: Blank, R: BoxesRates): ShippedPiece => {
  const cal = inp.rollStock ? rollThicknessIn(inp.rollStock) : num(allowanceOf(inp, R).cal);
  const pieces = blanksPerBox(inp);
  if (hasJoint(inp, blank)) {
    const l = blank.panels
      ? blank.panels.L + blank.panels.W
      : Math.max(0, ((blank.l - num(inp.glueTab)) * pieces) / 2);
    return { w: blank.w, l, folded: true, thickness: 2 * cal };
  }
  return { w: blank.w, l: blank.l, folded: false, thickness: pieces * cal };
};

/** The quote's, else the rate table's for how the piece ships. 0 = not bundled. */
export const bundleQtyOf = (inp: BoxesInputs, folded: boolean, R: BoxesRates): number => {
  const qty = inp.freight.bundleQty ?? (folded ? R.bundleQtyFolded : R.bundleQtyFlat);
  return Math.max(0, Math.floor(num(qty)));
};

const typedOr = (typed: number | null, rate: number) => (num(typed) > 0 ? num(typed) : num(rate));

/**
 * A worked-out quantity per pallet rounds down to whole bundles; a typed one stays. Without `auto`
 * (a laminated box's pieces) only a typed one counts.
 */
export const boxPallet = (
  inp: BoxesInputs,
  blank: Blank,
  R: BoxesRates,
  opts: { readonly auto?: boolean } = {},
): PalletFacts => {
  const piece = shippedPiece(inp, blank, R);
  const fr = inp.freight;
  // They stay out of the result (`PalletFacts.load`).
  const { rects: _rects, ...load } = palletLoad(piece, {
    thickness: piece.thickness,
    maxHeight: typedOr(fr.loadHeight, R.palletLoadHeightIn),
    pallet: {
      w: typedOr(fr.palletW, R.palletWidthIn),
      l: typedOr(fr.palletL, R.palletLengthIn),
    },
    overhang: num(R.palletOverhangIn),
  });
  // A departure: rl-erp's ⌊636 ÷ blank width⌋ × 2 reads the blank as if it were the pallet.
  const truck = truckLoad(load.footprint, {
    trailer: { w: num(R.truckWidthIn), l: num(R.truckLengthIn) },
    high: num(R.palletsHigh),
  });
  const bundleQty = bundleQtyOf(inp, piece.folded, R);
  const worked = wholeBundles(load.perPallet, bundleQty);
  const typedQty = Math.max(0, num(fr.perPallet));
  const typed = typedQty > 0;
  const perPallet = typed ? typedQty : opts.auto === false ? 0 : worked;
  return {
    piece: { w: piece.w, l: piece.l },
    folded: piece.folded,
    load,
    truck,
    typed,
    bundleQty,
    worked,
    bundles: bundlesIn(perPallet, bundleQty),
    perPallet,
    perTruck: truck.pallets * perPallet,
  };
};

const bundlesOf = (bundles: number, bundleQty: number) =>
  `${intText(bundles)} ${bundles === 1 ? "bundle" : "bundles"} of ${intText(bundleQty)}`;

/** "19 bundles of 25"; null when not bundled or not whole bundles. */
export const bundlesText = (p: PalletFacts): string | null =>
  p.bundles !== null && p.bundleQty > 0 ? bundlesOf(p.bundles, p.bundleQty) : null;

/** "350 in 14 bundles of 25 (4 a layer, 2 × 2, × 90 layers = 360)", "300 (typed; worked out …)". */
const perPalletText = (p: PalletFacts): string => {
  const { perLayer, text, layers, perPallet } = p.load;
  const bundles = bundlesIn(p.worked, p.bundleQty);
  const pattern = `${intText(perLayer)} a layer, ${text}, × ${intText(layers)} layers`;
  const worked =
    perPallet > 0
      ? `${intText(p.worked)}${bundles === null ? "" : ` in ${bundlesOf(bundles, p.bundleQty)}`} (${pattern}${p.worked === perPallet ? "" : ` = ${intText(perPallet)}`})`
      : "—";
  return p.typed ? `${intText(p.perPallet)} (typed; worked out ${worked})` : worked;
};

export const palletText = (p: PalletFacts): string => {
  const { load, pallet, loadHeight } = p.load;
  return [
    perPalletText(p),
    `${p.folded ? "knocked down" : "flat"} ${dimsText(p.piece.w, p.piece.l)} in`,
    `load ${dimsText(load.w, load.l, loadHeight)} in on a ${dimsText(pallet.w, pallet.l)} pallet`,
  ].join(" · ");
};
