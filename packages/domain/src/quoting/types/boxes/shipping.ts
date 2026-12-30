import { inchesText, intText, num } from "../../common.ts";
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

/**
 * How a box quote ships (docs/quoting.md, "Pallets and trucks"): the piece as it sits on the
 * pallet, the pallet pattern, the quantity per pallet and the truck.
 */

export interface ShippedPiece extends Size2 {
  /** Knocked down: a box with a manufacturer's joint, folded flat. */
  readonly folded: boolean;
  /** Inches of stack per piece. */
  readonly thickness: number;
}

/**
 * The piece as it ships. A box with a manufacturer's joint (the same rule as the spec's glue
 * flap, `hasJoint`) ships knocked down: glued into a tube and folded flat on two opposite
 * corner scores, so it is the blank width by one length panel plus one width panel (the glue
 * tab folds inside, under the closing panel), and two boards thick. A formula blank with a tab
 * (specialty FOL top RSC bottom) has no panels: (blank length − tab) ÷ 2. Everything else
 * (pads, trays, wraps, die cut, two-piece and manual specialty blanks) ships flat at the blank
 * size, one board thick.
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

/**
 * Pieces in a bundle: the quote's, else the rate table's for how the piece ships (a knocked-down
 * box, or flat). 0 = not bundled.
 */
export const bundleQtyOf = (inp: BoxesInputs, folded: boolean, R: BoxesRates): number => {
  const typed = inp.freight.bundleQty;
  const qty =
    typed !== null && typed !== undefined
      ? num(typed)
      : num(folded ? R.bundleQtyFolded : R.bundleQtyFlat);
  return Math.max(0, Math.floor(qty));
};

/**
 * The pallet and truck for a box quote. The worked-out quantity per pallet rounds down to whole
 * bundles; a typed one stays as typed. With `auto` a quantity per pallet of 0 is worked out;
 * without it (a laminated box's pieces) only a typed quantity counts.
 */
export const boxPallet = (
  inp: BoxesInputs,
  blank: Blank,
  R: BoxesRates,
  opts: { readonly auto?: boolean } = {},
): PalletFacts => {
  const piece = shippedPiece(inp, blank, R);
  const fr = inp.freight;
  // The pieces' positions stay out of the result (`PalletFacts.load`).
  const { rects: _rects, ...load } = palletLoad(piece, {
    thickness: piece.thickness,
    maxHeight: num(fr.loadHeight) > 0 ? num(fr.loadHeight) : num(R.palletLoadHeightIn),
    pallet: {
      w: num(fr.palletW) > 0 ? num(fr.palletW) : num(R.palletWidthIn),
      l: num(fr.palletL) > 0 ? num(fr.palletL) : num(R.palletLengthIn),
    },
    overhang: num(R.palletOverhangIn),
  });
  // RL One departs from rl-erp here: rl-erp's pallets per truck is ⌊636 ÷ blank width⌋ × 2
  // (its jumbo.xlsm D7), which reads the blank as if it were the pallet. RL One lays the
  // loaded pallets (pallet plus overhang) on the trailer floor instead.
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

/** "19 bundles of 25", or nothing when not bundled or not whole bundles. */
export const bundlesText = (p: PalletFacts): string | null =>
  p.bundles !== null && p.bundleQty > 0
    ? `${intText(p.bundles)} ${p.bundles === 1 ? "bundle" : "bundles"} of ${intText(p.bundleQty)}`
    : null;

/**
 * "360 (4 a layer, 2 × 2, × 90 layers)", "350 in 14 bundles of 25 (4 a layer, 2 × 2, × 90
 * layers = 360)" or "300 (typed; worked out 360)".
 */
export const perPalletText = (p: PalletFacts): string => {
  const L = p.load;
  const pattern = `${intText(L.perLayer)} a layer, ${L.text}, × ${intText(L.layers)} layers`;
  const rounded = p.worked !== L.perPallet;
  const bundles = p.bundleQty > 0 ? bundlesIn(p.worked, p.bundleQty) : null;
  const worked =
    L.perPallet > 0
      ? `${intText(p.worked)}${bundles !== null ? ` in ${intText(bundles)} ${bundles === 1 ? "bundle" : "bundles"} of ${intText(p.bundleQty)}` : ""} (${pattern}${rounded ? ` = ${intText(L.perPallet)}` : ""})`
      : "—";
  return p.typed ? `${intText(p.perPallet)} (typed; worked out ${worked})` : worked;
};

/** "44 × 42 × 28.125 in on a 40 × 48 pallet". */
export const loadText = (p: PalletFacts): string =>
  `${inchesText(p.load.load.w)} × ${inchesText(p.load.load.l)} × ${inchesText(p.load.loadHeight)} in on a ${inchesText(p.load.pallet.w)} × ${inchesText(p.load.pallet.l)} pallet`;

/** How it ships: "knocked down 22 × 21" or "flat 11 × 11". */
export const shipsText = (p: PalletFacts): string =>
  `${p.folded ? "knocked down" : "flat"} ${inchesText(p.piece.w)} × ${inchesText(p.piece.l)} in`;
