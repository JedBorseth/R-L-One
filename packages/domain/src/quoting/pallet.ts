/**
 * Pallets and trucks (docs/quoting.md, "Pallets and trucks"): how many pieces go on a layer, a
 * pallet and a truck. Pure and engine-neutral, so any quote type can use it; the boxes engine
 * does today.
 *
 * Sizes are inches. A pallet is `w` across (40) by `l` along (48). A piece is `w` × `l` as it
 * ships (a glued box knocked down, else the flat blank); "turned" means its `l` runs across the
 * pallet's `w`.
 */

export interface Size2 {
  readonly w: number;
  readonly l: number;
}

/** One piece on the layer, inches from the pallet's corner (negative where it overhangs). */
interface PalletRect {
  readonly x: number;
  readonly y: number;
  /** Across the pallet's width. */
  readonly w: number;
  /** Along the pallet's length. */
  readonly l: number;
  readonly turned: boolean;
}

export interface LayerPattern {
  readonly pallet: Size2;
  /** Overhang allowed per side. */
  readonly allowed: number;
  readonly perLayer: number;
  /** Where each piece sits, for a drawing. The load is centred on the pallet. */
  readonly rects: ReadonlyArray<PalletRect>;
  /** "2 × 2", "4 × 3 turned", "3 × 1 + 2 turned". */
  readonly text: string;
  /** The pieces' outline: across × along. */
  readonly load: Size2;
  /** Overhang per side actually used: `w` each side of the pallet's width, `l` each end. */
  readonly overhang: Size2;
  /** Pallet plus overhang: the floor space the loaded pallet takes. */
  readonly footprint: Size2;
  /** The piece is bigger than the pallet plus the overhang: it ships one per layer. */
  readonly oversize: boolean;
  /** One block of pieces, all the same way round. */
  readonly grid: boolean;
}

export interface PalletLoad extends LayerPattern {
  /** Inches of stack per piece (board caliper, two for a knocked-down box). */
  readonly thickness: number;
  /** Highest stack allowed, inches (pieces only, not the pallet). */
  readonly maxHeight: number;
  readonly layers: number;
  readonly perPallet: number;
  /** Height of the stack, inches. */
  readonly loadHeight: number;
}

export interface TruckLoad {
  /** Pallets across the trailer's width and along its length, on the floor. */
  readonly across: number;
  readonly along: number;
  /** Pallets stacked one on another. */
  readonly high: number;
  /** The pallets' length runs across the trailer. */
  readonly turned: boolean;
  readonly pallets: number;
}

/** What an engine carries on its result (`CalcResult.pallet`): the pallet and truck for the job. */
export interface PalletFacts {
  /** The piece as it ships, inches. */
  readonly piece: Size2;
  /** Ships knocked down: a glued box folded flat. */
  readonly folded: boolean;
  /**
   * The worked-out pallet: pattern, layers, quantity, load. Without the pieces' positions,
   * which a small piece has hundreds of: a drawing takes them from `layerPattern` again, so a
   * saved quote's results stay small.
   */
  readonly load: Omit<PalletLoad, "rects">;
  readonly truck: TruckLoad;
  /** The quote typed its quantity per pallet, which wins over the worked-out one. */
  readonly typed: boolean;
  /** Pieces in a bundle; 0 when the pieces are not bundled. */
  readonly bundleQty: number;
  /**
   * The worked-out quantity per pallet in whole bundles: `load.perPallet` rounded down to a
   * multiple of `bundleQty` (`wholeBundles`); `load.perPallet` when not bundled.
   */
  readonly worked: number;
  /** Whole bundles on a pallet at `perPallet`; null when not bundled or not whole bundles. */
  readonly bundles: number | null;
  /** Pieces per pallet in use: typed, else worked out (`worked`). */
  readonly perPallet: number;
  /** Pieces per truck: pallets per truck × `perPallet`. */
  readonly perTruck: number;
}

/** The standard North American pallet. */
const DEFAULT_PALLET: Size2 = { w: 40, l: 48 };
/** A 53 ft dry van's inside length (rl-erp's 636) and width. */
const DEFAULT_TRAILER: Size2 = { w: 98, l: 636 };

const EPS = 1e-9;
const fit = (span: number, piece: number) =>
  piece > 0 && span > 0 ? Math.max(0, Math.floor(span / piece + EPS)) : 0;
const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

/** Pieces laid the same way round, each `a` across by `b` along. */
interface Block {
  readonly x: number;
  readonly y: number;
  readonly cols: number;
  readonly rows: number;
  readonly a: number;
  readonly b: number;
  readonly turned: boolean;
}

const blockCount = (b: Block) => b.cols * b.rows;

/** The best layer pattern for `piece` on `pallet` with `overhang` allowed per side. */
export const layerPattern = (
  piece: Size2,
  opts: { readonly pallet?: Size2 | undefined; readonly overhang?: number | undefined } = {},
): LayerPattern => {
  const pallet = {
    w: pos(opts.pallet?.w ?? DEFAULT_PALLET.w),
    l: pos(opts.pallet?.l ?? DEFAULT_PALLET.l),
  };
  const allowed = pos(opts.overhang ?? 0);
  const pw = pos(piece.w);
  const pl = pos(piece.l);
  if (!(pw > 0 && pl > 0 && pallet.w > 0 && pallet.l > 0)) {
    return {
      pallet,
      allowed,
      perLayer: 0,
      rects: [],
      text: "—",
      load: { w: 0, l: 0 },
      overhang: { w: 0, l: 0 },
      footprint: pallet,
      oversize: false,
      grid: true,
    };
  }
  const W = pallet.w + 2 * allowed;
  const L = pallet.l + 2 * allowed;
  const straight = { a: pw, b: pl, turned: false };
  const turned = { a: pl, b: pw, turned: true };

  const layOut = (blocks: ReadonlyArray<Block>) => {
    const load = {
      w: Math.max(...blocks.map((b) => b.x + b.cols * b.a)),
      l: Math.max(...blocks.map((b) => b.y + b.rows * b.b)),
    };
    const overhang = {
      w: Math.max(0, (load.w - pallet.w) / 2),
      l: Math.max(0, (load.l - pallet.l) / 2),
    };
    const count = (some: ReadonlyArray<Block>) => some.reduce((a, b) => a + blockCount(b), 0);
    return {
      blocks,
      load,
      overhang,
      over: overhang.w + overhang.l,
      perLayer: count(blocks),
      turned: count(blocks.filter((b) => b.turned)),
    };
  };
  type Layout = ReturnType<typeof layOut>;

  // A plain grid each way round, then two blocks split across or along, the second block the
  // other way round in the strip the first leaves.
  const layouts: Array<Layout> = [];
  for (const [one, two] of [
    [straight, turned],
    [turned, straight],
  ] as const) {
    const cols = fit(W, one.a);
    const rows = fit(L, one.b);
    if (cols * rows === 0) continue;
    const add = (c: number, r: number, second?: Block) => {
      if (second && blockCount(second) === 0) return;
      layouts.push(layOut([{ x: 0, y: 0, cols: c, rows: r, ...one }, ...(second ? [second] : [])]));
    };
    add(cols, rows);
    for (let c = 1; c <= cols; c++) {
      const x = c * one.a;
      add(c, rows, { x, y: 0, cols: fit(W - x, two.a), rows: fit(L, two.b), ...two });
    }
    for (let r = 1; r <= rows; r++) {
      const y = r * one.b;
      add(cols, r, { x: 0, y, cols: fit(W, two.a), rows: fit(L - y, two.b), ...two });
    }
  }

  const oversize = layouts.length === 0;
  const best = oversize
    ? // Too big for the pallet plus overhang: one a layer, the way round that hangs over least.
      [straight, turned]
        .map((way) => layOut([{ x: 0, y: 0, cols: 1, rows: 1, ...way }]))
        .reduce((a, b) => {
          const most = (p: Layout) => Math.max(p.overhang.w, p.overhang.l);
          return (most(b) - most(a) || b.over - a.over) < 0 ? b : a;
        })
    : layouts.reduce((a, b) => {
        const worse =
          a.perLayer - b.perLayer ||
          (Math.abs(b.over - a.over) > EPS ? b.over - a.over : 0) ||
          b.blocks.length - a.blocks.length ||
          b.turned - a.turned;
        return worse < 0 ? b : a;
      });

  const { blocks, load, overhang, perLayer } = best;
  const x0 = (pallet.w - load.w) / 2;
  const y0 = (pallet.l - load.l) / 2;
  const rects = blocks.flatMap((b) =>
    Array.from({ length: blockCount(b) }, (_, i) => ({
      x: x0 + b.x + (i % b.cols) * b.a,
      y: y0 + b.y + Math.floor(i / b.cols) * b.b,
      w: b.a,
      l: b.b,
      turned: b.turned,
    })),
  );
  const grid = blocks.length === 1;
  // Of two blocks, the straight one is written out.
  const main = blocks.find((b) => grid || !b.turned) as Block;
  const more = grid ? (main.turned ? " turned" : "") : ` + ${best.turned} turned`;
  return {
    pallet,
    allowed,
    perLayer,
    rects,
    text: `${oversize ? "1" : `${main.cols} × ${main.rows}`}${more}`,
    load,
    overhang,
    footprint: oversize
      ? { w: Math.max(pallet.w, load.w), l: Math.max(pallet.l, load.l) }
      : { w: pallet.w + 2 * overhang.w, l: pallet.l + 2 * overhang.l },
    oversize,
    grid,
  };
};

/**
 * Pieces per pallet: the layer pattern × ⌊max height ÷ thickness per piece⌋ layers (at least
 * one layer when a piece is thicker than the height allowed).
 */
export const palletLoad = (
  piece: Size2,
  opts: {
    readonly thickness: number;
    readonly maxHeight: number;
    readonly pallet?: Size2 | undefined;
    readonly overhang?: number | undefined;
  },
): PalletLoad => {
  const layer = layerPattern(piece, opts);
  const thickness = pos(opts.thickness);
  const maxHeight = pos(opts.maxHeight);
  const layers =
    layer.perLayer > 0 && thickness > 0 && maxHeight > 0
      ? Math.max(1, Math.floor(maxHeight / thickness + EPS))
      : 0;
  return {
    ...layer,
    thickness,
    maxHeight,
    layers,
    perPallet: layer.perLayer * layers,
    loadHeight: layers * thickness,
  };
};

/**
 * A quantity per pallet rounded down to whole bundles of `bundleQty`: 487 in bundles of 25 is
 * 475 (19 bundles). Unchanged when not bundled (0) or when not even one bundle fits, so a pallet
 * of a few big pieces never comes to none.
 */
export const wholeBundles = (perPallet: number, bundleQty: number): number => {
  const qty = pos(perPallet);
  const b = Math.floor(pos(bundleQty) + EPS);
  if (b <= 0) return qty;
  const n = Math.floor(qty / b + EPS);
  return n > 0 ? n * b : qty;
};

/** Whole bundles in `perPallet`, or null when not bundled or not a whole number of bundles. */
export const bundlesIn = (perPallet: number, bundleQty: number): number | null => {
  const b = Math.floor(pos(bundleQty) + EPS);
  const qty = pos(perPallet);
  if (b <= 0 || qty <= 0) return null;
  const n = qty / b;
  return Math.abs(n - Math.round(n)) < EPS ? Math.round(n) : null;
};

/**
 * Pallets per truck: loaded pallets (pallet plus overhang) on the trailer floor, whichever way
 * round fits more (the pallet's width across the trailer first on a tie), times pallets
 * stacked high.
 */
export const truckLoad = (
  footprint: Size2,
  opts: { readonly trailer?: Size2 | undefined; readonly high?: number | undefined } = {},
): TruckLoad => {
  const tw = pos(opts.trailer?.w ?? DEFAULT_TRAILER.w);
  const tl = pos(opts.trailer?.l ?? DEFAULT_TRAILER.l);
  const high = Math.max(1, Math.floor(pos(opts.high ?? 1) + EPS));
  const fw = pos(footprint.w);
  const fl = pos(footprint.l);
  const straight = { across: fit(tw, fw), along: fit(tl, fl), turned: false };
  const turned = { across: fit(tw, fl), along: fit(tl, fw), turned: true };
  const best = turned.across * turned.along > straight.across * straight.along ? turned : straight;
  return { ...best, high, pallets: best.across * best.along * high };
};
