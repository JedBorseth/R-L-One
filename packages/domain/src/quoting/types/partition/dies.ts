/**
 * Die-cut partition layouts (Trello card 121, Mike, December 2026): "Die cut, together: one die
 * making 1, 2 or more full partitions. Die cut, separately: a die for each piece. The number
 * out doesn't have to match." A die-cut sheet has trim all round the die: "0.5" around the
 * whole die size, so the sheet is 1" bigger than the die in width and in length. A 20 x 25 die
 * needs a 21 x 26 sheet."
 *
 * Slotted pieces are cut on common lines with no trim (`layout.ts`, `sets.ts`); a die is laid
 * out the same way, then the trim is added round it:
 *
 *   custom  the die is the most pieces (or the least-trim whole partitions) that fit inside the
 *           largest sheet less the trim; the sheet is the die plus the trim
 *   stock   the sheet is the stock sheet; the die is what fits inside it less the trim
 *   roll    chipboard: the sheet is a roll width wide, the die across it less the trim, and the
 *           sheet as long as the die plus the trim
 *
 * A number out typed by hand fixes the die's count; a die size typed by hand fixes its size.
 */
import type { PartitionPieceLayout } from "./layout.ts";
import {
  type PartitionSetLayout,
  type PartitionSetPieces,
  partitionSetsCustom,
  partitionSetsOnSheet,
  TRIM_TIE_PCT,
} from "./sets.ts";

/** A die as the estimator left it: 0 = worked out. */
export interface PartitionDieInput {
  /** Pieces the die cuts. */
  readonly out: number;
  /** The die's size, inches. */
  readonly w: number;
  readonly l: number;
}

const EPS = 1e-9;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fit = (span: number, piece: number) =>
  piece > 0 && span > 0 ? Math.max(0, Math.floor(span / piece + EPS)) : 0;

const NO_PIECE: PartitionPieceLayout = {
  up: 0,
  cols: 0,
  rows: 0,
  sheetW: 0,
  sheetL: 0,
  trimPct: 0,
};

interface Grid {
  readonly cols: number;
  readonly rows: number;
  /** The die's size: cols × the piece across, rows × the piece along. */
  readonly w: number;
  readonly l: number;
}

/** The most pieces in a grid inside `maxW` × `maxL`, either way round. */
const mostGrid = (pw: number, pl: number, maxW: number, maxL: number): Grid | null => {
  let best: Grid | null = null;
  for (const [across, along] of [
    [pw, pl],
    [pl, pw],
  ] as const) {
    const cols = fit(maxW, across);
    const rows = fit(maxL, along);
    if (!(cols > 0 && rows > 0)) continue;
    if (best === null || cols * rows > best.cols * best.rows) {
      best = { cols, rows, w: cols * across, l: rows * along };
    }
  }
  return best;
};

/**
 * A die of exactly `out` pieces in a grid inside `maxW` × `maxL`: of the ways that fit, the most
 * compact (the shorter longest side, then the narrower). null when none fits.
 */
const gridOf = (pw: number, pl: number, out: number, maxW: number, maxL: number): Grid | null => {
  let best: Grid | null = null;
  for (let cols = 1; cols <= out; cols++) {
    if (out % cols !== 0) continue;
    const rows = out / cols;
    for (const [across, along] of [
      [pw, pl],
      [pl, pw],
    ] as const) {
      const w = cols * across;
      const l = rows * along;
      if (w > maxW + EPS || l > maxL + EPS) continue;
      if (
        best === null ||
        Math.max(w, l) < Math.max(best.w, best.l) - EPS ||
        (Math.abs(Math.max(w, l) - Math.max(best.w, best.l)) < EPS && w < best.w - EPS)
      ) {
        best = { cols, rows, w, l };
      }
    }
  }
  return best;
};

/** A die's grid: typed size and count, a typed count, or the most that fit. */
const dieGrid = (
  pw: number,
  pl: number,
  die: PartitionDieInput,
  maxW: number,
  maxL: number,
): Grid | null => {
  const out = Math.max(0, Math.round(die.out));
  if (die.w > 0 && die.l > 0) {
    // A die typed by hand: its size as typed, its count typed or what the grid fits in it.
    const g = out > 0 ? gridOf(pw, pl, out, die.w, die.l) : mostGrid(pw, pl, die.w, die.l);
    const n = out > 0 ? out : g ? g.cols * g.rows : 0;
    if (!(n > 0)) return null;
    return { cols: g?.cols ?? n, rows: g?.rows ?? 1, w: die.w, l: die.l };
  }
  return out > 0 ? gridOf(pw, pl, out, maxW, maxL) : mostGrid(pw, pl, maxW, maxL);
};

const pieceTrim = (pw: number, pl: number, up: number, sheetW: number, sheetL: number) =>
  up > 0 && sheetW * sheetL > 0 ? Math.max(0, (1 - (up * pw * pl) / (sheetW * sheetL)) * 100) : 0;

/**
 * One piece's die and the sheet it runs on (die cut, pieces cut separately). `mode` "custom":
 * the die inside the stock sheet less the trim, the sheet the die plus the trim; "stock": the
 * stock sheet; "roll": the narrowest-trim roll width of `widths`, the sheet as long as the die
 * plus the trim, up to `maxL`.
 */
export const partitionPieceDie = (
  pw: number,
  pl: number,
  die: PartitionDieInput,
  trim: number,
  sheet:
    | { readonly mode: "custom" | "stock"; readonly w: number; readonly l: number }
    | { readonly mode: "roll"; readonly widths: ReadonlyArray<number>; readonly maxL: number },
): PartitionPieceLayout => {
  const t = Math.max(0, trim);
  if (!(pw > 0 && pl > 0)) return NO_PIECE;
  if (sheet.mode !== "roll") {
    if (!(sheet.w > 0 && sheet.l > 0)) return { ...NO_PIECE, sheetW: sheet.w, sheetL: sheet.l };
    const g = dieGrid(pw, pl, die, sheet.w - 2 * t, sheet.l - 2 * t);
    if (g === null) return { ...NO_PIECE, sheetW: sheet.w, sheetL: sheet.l };
    const up = g.cols * g.rows;
    const sheetW = sheet.mode === "stock" ? sheet.w : r3(g.w + 2 * t);
    const sheetL = sheet.mode === "stock" ? sheet.l : r3(g.l + 2 * t);
    return {
      up,
      cols: g.cols,
      rows: g.rows,
      sheetW,
      sheetL,
      trimPct: pieceTrim(pw, pl, up, sheetW, sheetL),
      die: { w: r3(g.w), l: r3(g.l) },
    };
  }
  let best: PartitionPieceLayout | null = null;
  for (const RW of sheet.widths.filter((w) => w > 0)) {
    const g = dieGrid(pw, pl, die, RW - 2 * t, sheet.maxL - 2 * t);
    // A die typed by hand must still go across the roll.
    if (g === null || g.w > RW - 2 * t + EPS) continue;
    const up = g.cols * g.rows;
    const sheetL = r3(g.l + 2 * t);
    const lay: PartitionPieceLayout = {
      up,
      cols: g.cols,
      rows: g.rows,
      sheetW: RW,
      sheetL,
      trimPct: pieceTrim(pw, pl, up, RW, sheetL),
      roll: true,
      rollW: RW,
      die: { w: r3(g.w), l: r3(g.l) },
    };
    if (
      best === null ||
      lay.trimPct < best.trimPct - EPS ||
      (Math.abs(lay.trimPct - best.trimPct) < EPS && lay.up > best.up)
    ) {
      best = lay;
    }
  }
  return best ?? NO_PIECE;
};

/** The size whole-partition strips take: strips × H one way, the longest strip the other. */
const extentOf = (lay: PartitionSetLayout, h: number) => {
  const across = lay.strips * h;
  const along = Math.max(0, ...lay.patterns.map((p) => p.used));
  return lay.run === "length" ? { w: across, l: along } : { w: along, l: across };
};

const setArea = (p: PartitionSetPieces) => p.h * (p.longN * p.longL + p.shortN * p.shortL);
const setTrim = (p: PartitionSetPieces, sets: number, w: number, l: number) =>
  w * l > 0 ? Math.max(0, (1 - (sets * setArea(p)) / (w * l)) * 100) : 0;

const NO_SET: PartitionSetLayout = {
  sets: 0,
  sheetW: 0,
  sheetL: 0,
  run: "length",
  strips: 0,
  patterns: [],
  trimPct: 0,
};

/**
 * One die making whole partitions (die cut, pieces cut together): the strips laid out inside
 * the sheet less the trim, as slotted whole partitions are (`sets.ts`), with the die their
 * size and the trim round it. `typed` partitions a die, or 0 for the layout's own.
 */
export const partitionSetDie = (
  pieces: PartitionSetPieces,
  trim: number,
  typed: number,
  sheet:
    | { readonly mode: "custom" | "stock"; readonly w: number; readonly l: number }
    | { readonly mode: "roll"; readonly widths: ReadonlyArray<number>; readonly maxL: number },
): PartitionSetLayout => {
  const t = Math.max(0, trim);
  const withDie = (lay: PartitionSetLayout, sheetW: number, sheetL: number, roll?: number) => {
    const die = extentOf(lay, pieces.h);
    return {
      ...lay,
      sheetW: r3(sheetW),
      sheetL: r3(sheetL),
      trimPct: setTrim(pieces, lay.sets, sheetW, sheetL),
      die: { w: r3(die.w), l: r3(die.l) },
      ...(roll === undefined ? {} : { roll: true, rollW: roll }),
    };
  };
  if (sheet.mode !== "roll") {
    if (sheet.mode === "stock") {
      if (!(sheet.w > 0 && sheet.l > 0)) return { ...NO_SET, sheetW: sheet.w, sheetL: sheet.l };
      const onSheet = partitionSetsOnSheet(pieces, sheet.w - 2 * t, sheet.l - 2 * t, typed);
      return onSheet.sets > 0
        ? withDie(onSheet, sheet.w, sheet.l)
        : { ...NO_SET, sheetW: sheet.w, sheetL: sheet.l };
    }
    const lay = partitionSetsCustom(pieces, sheet.w - 2 * t, sheet.l - 2 * t, typed);
    if (!(lay.sets > 0)) return NO_SET;
    const die = extentOf(lay, pieces.h);
    return withDie(lay, die.w + 2 * t, die.l + 2 * t);
  }
  const options = sheet.widths
    .filter((w) => w > 2 * t)
    .flatMap((RW) => {
      const lay = partitionSetsCustom(pieces, RW - 2 * t, sheet.maxL - 2 * t, typed);
      if (!(lay.sets > 0)) return [];
      const die = extentOf(lay, pieces.h);
      return [withDie(lay, RW, die.l + 2 * t, RW)];
    });
  if (!options.length) return NO_SET;
  // As the slotted roll layout: the least trim (within a point), then the most partitions.
  const least = Math.min(...options.map((o) => o.trimPct));
  return (
    options
      .filter((o) => o.trimPct <= least + TRIM_TIE_PCT + EPS)
      .sort((a, b) => b.sets - a.sets || a.trimPct - b.trimPct)[0] ?? NO_SET
  );
};
