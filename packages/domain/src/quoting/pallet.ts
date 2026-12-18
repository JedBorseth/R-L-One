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
export interface PalletRect {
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
export const DEFAULT_PALLET: Size2 = { w: 40, l: 48 };
/** A 53 ft dry van's inside length (rl-erp's 636) and width. */
export const DEFAULT_TRAILER: Size2 = { w: 98, l: 636 };

const EPS = 1e-9;
const fit = (span: number, piece: number) =>
  piece > 0 && span > 0 ? Math.max(0, Math.floor(span / piece + EPS)) : 0;
const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

interface Block {
  readonly x: number;
  readonly y: number;
  readonly cols: number;
  readonly rows: number;
  /** Piece size as laid in this block. */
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
  const empty: LayerPattern = {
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
  if (!(pw > 0 && pl > 0 && pallet.w > 0 && pallet.l > 0)) return empty;
  const W = pallet.w + 2 * allowed;
  const L = pallet.l + 2 * allowed;
  const orient = [
    { a: pw, b: pl, turned: false },
    { a: pl, b: pw, turned: true },
  ] as const;

  // Candidates: a plain grid each way round, then two blocks split across or along, the
  // second block the other way round in the strip the first leaves.
  const cands: Array<ReadonlyArray<Block>> = [];
  for (const o of orient) {
    const cols = fit(W, o.a);
    const rows = fit(L, o.b);
    if (cols * rows > 0) cands.push([{ x: 0, y: 0, cols, rows, ...o }]);
  }
  for (const [i, o1] of orient.entries()) {
    const o2 = orient[1 - i] as (typeof orient)[number];
    // Side by side across the width.
    const rows1 = fit(L, o1.b);
    for (let c1 = 1; c1 <= fit(W, o1.a) && rows1 > 0; c1++) {
      const rest = W - c1 * o1.a;
      const cols2 = fit(rest, o2.a);
      const rows2 = fit(L, o2.b);
      if (cols2 * rows2 === 0) continue;
      cands.push([
        { x: 0, y: 0, cols: c1, rows: rows1, ...o1 },
        { x: c1 * o1.a, y: 0, cols: cols2, rows: rows2, ...o2 },
      ]);
    }
    // One after the other along the length.
    const cols1 = fit(W, o1.a);
    for (let r1 = 1; r1 <= fit(L, o1.b) && cols1 > 0; r1++) {
      const rest = L - r1 * o1.b;
      const rows2 = fit(rest, o2.b);
      const cols2 = fit(W, o2.a);
      if (cols2 * rows2 === 0) continue;
      cands.push([
        { x: 0, y: 0, cols: cols1, rows: r1, ...o1 },
        { x: 0, y: r1 * o1.b, cols: cols2, rows: rows2, ...o2 },
      ]);
    }
  }

  const outline = (blocks: ReadonlyArray<Block>): Size2 => ({
    w: Math.max(...blocks.map((b) => b.x + b.cols * b.a)),
    l: Math.max(...blocks.map((b) => b.y + b.rows * b.b)),
  });
  const over = (load: Size2): Size2 => ({
    w: Math.max(0, (load.w - pallet.w) / 2),
    l: Math.max(0, (load.l - pallet.l) / 2),
  });

  if (!cands.length) {
    // Too big for the pallet plus overhang: one a layer, the way round that hangs over least.
    const best = [...orient].sort((p, q) => {
      const op = over({ w: p.a, l: p.b });
      const oq = over({ w: q.a, l: q.b });
      return Math.max(op.w, op.l) - Math.max(oq.w, oq.l) || op.w + op.l - (oq.w + oq.l);
    })[0] as (typeof orient)[number];
    const load = { w: best.a, l: best.b };
    const o = over(load);
    return {
      pallet,
      allowed,
      perLayer: 1,
      rects: [
        {
          x: (pallet.w - load.w) / 2,
          y: (pallet.l - load.l) / 2,
          w: load.w,
          l: load.l,
          turned: best.turned,
        },
      ],
      text: best.turned ? "1 turned" : "1",
      load,
      overhang: o,
      footprint: { w: Math.max(pallet.w, load.w), l: Math.max(pallet.l, load.l) },
      oversize: true,
      grid: true,
    };
  }

  const score = (blocks: ReadonlyArray<Block>) => {
    const o = over(outline(blocks));
    return {
      n: blocks.reduce((a, b) => a + blockCount(b), 0),
      over: o.w + o.l,
      grid: blocks.length === 1 ? 0 : 1,
      turned: blocks.reduce((a, b) => a + (b.turned ? blockCount(b) : 0), 0),
    };
  };
  let best = cands[0] as ReadonlyArray<Block>;
  let bs = score(best);
  for (const c of cands.slice(1)) {
    const s = score(c);
    const better =
      s.n !== bs.n
        ? s.n > bs.n
        : Math.abs(s.over - bs.over) > EPS
          ? s.over < bs.over
          : s.grid !== bs.grid
            ? s.grid < bs.grid
            : s.turned < bs.turned;
    if (better) {
      best = c;
      bs = s;
    }
  }

  const load = outline(best);
  const ox = (pallet.w - load.w) / 2;
  const oy = (pallet.l - load.l) / 2;
  const rects: Array<PalletRect> = [];
  for (const b of best) {
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c < b.cols; c++) {
        rects.push({
          x: ox + b.x + c * b.a,
          y: oy + b.y + r * b.b,
          w: b.a,
          l: b.b,
          turned: b.turned,
        });
      }
    }
  }
  const o = over(load);
  const blockText = (b: Block) => `${b.cols} × ${b.rows}${b.turned ? " turned" : ""}`;
  let text: string;
  if (best.length === 1) text = blockText(best[0] as Block);
  else {
    const straight = best.find((b) => !b.turned) as Block;
    const turned = best.find((b) => b.turned) as Block;
    text = `${straight.cols} × ${straight.rows} + ${blockCount(turned)} turned`;
  }
  return {
    pallet,
    allowed,
    perLayer: bs.n,
    rects,
    text,
    load,
    overhang: o,
    footprint: { w: pallet.w + 2 * o.w, l: pallet.l + 2 * o.l },
    oversize: false,
    grid: best.length === 1,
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
