/**
 * Die-cut partition layouts (Trello card 121): pieces sit in the die on common lines as slotted
 * ones do (`layout.ts`, `sets.ts`), then the sheet has trim all round the whole die: 0.5" makes a
 * 20 × 25 die a 21 × 26 sheet.
 *
 *   custom  the most pieces (or the least-trim whole partitions) inside the largest sheet less
 *           the trim; the sheet is the die plus the trim
 *   stock   the sheet is the stock sheet; the die is what fits inside it less the trim
 *   roll    a roll width wide, and as long as the die plus the trim
 *
 * A number out or a die size typed by hand fixes it.
 */
import { fit, r3 } from "../shared.ts";
import { NO_PARTITION_PIECE, type PartitionPieceLayout, partitionPieceTurns } from "./layout.ts";
import {
  NO_PARTITION_SETS,
  type PartitionSetLayout,
  type PartitionSetPieces,
  partitionSetsCustom,
  partitionSetsOnSheet,
  partitionSetTrim,
  TRIM_TIE_PCT,
} from "./sets.ts";

/** A die as the estimator left it: 0 = worked out. */
export interface PartitionDieInput {
  readonly out: number;
  readonly w: number;
  readonly l: number;
}

const EPS = 1e-9;

/** "custom": inside `w` × `l`; "stock": that sheet; "roll": one of `widths`, up to `maxL` long. */
type DieRoom =
  | { readonly mode: "custom" | "stock"; readonly w: number; readonly l: number }
  | { readonly mode: "roll"; readonly widths: ReadonlyArray<number>; readonly maxL: number };

interface Grid {
  readonly cols: number;
  readonly rows: number;
  readonly w: number;
  readonly l: number;
}

/** The most pieces in a grid inside `maxW` × `maxL`, either way round. */
const mostGrid = (pw: number, pl: number, maxW: number, maxL: number): Grid | null => {
  let best: Grid | null = null;
  for (const [across, along] of partitionPieceTurns(pw, pl)) {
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
 * Exactly `out` pieces in a grid: of the ways that fit, the most compact (the shorter longest
 * side, then the narrower).
 */
const gridOf = (pw: number, pl: number, out: number, maxW: number, maxL: number): Grid | null => {
  let best: Grid | null = null;
  for (let cols = 1; cols <= out; cols++) {
    if (out % cols !== 0) continue;
    const rows = out / cols;
    for (const [across, along] of partitionPieceTurns(pw, pl)) {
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

/** One piece's die and the sheet it runs on (die cut, pieces cut separately). */
export const partitionPieceDie = (
  pw: number,
  pl: number,
  die: PartitionDieInput,
  trim: number,
  sheet: DieRoom,
): PartitionPieceLayout => {
  const t = Math.max(0, trim);
  if (!(pw > 0 && pl > 0)) return NO_PARTITION_PIECE;
  const layoutOf = (g: Grid, sheetW: number, sheetL: number): PartitionPieceLayout => {
    const up = g.cols * g.rows;
    const area = sheetW * sheetL;
    return {
      up,
      cols: g.cols,
      rows: g.rows,
      sheetW,
      sheetL,
      trimPct: area > 0 ? Math.max(0, (1 - (up * pw * pl) / area) * 100) : 0,
      die: { w: r3(g.w), l: r3(g.l) },
    };
  };
  if (sheet.mode !== "roll") {
    const { w, l } = sheet;
    const g = w > 0 && l > 0 ? dieGrid(pw, pl, die, w - 2 * t, l - 2 * t) : null;
    if (g === null) return { ...NO_PARTITION_PIECE, sheetW: w, sheetL: l };
    return sheet.mode === "stock"
      ? layoutOf(g, w, l)
      : layoutOf(g, r3(g.w + 2 * t), r3(g.l + 2 * t));
  }
  let best: PartitionPieceLayout | null = null;
  for (const RW of sheet.widths.filter((w) => w > 0)) {
    const g = dieGrid(pw, pl, die, RW - 2 * t, sheet.maxL - 2 * t);
    // A die typed by hand must still go across the roll.
    if (g === null || g.w > RW - 2 * t + EPS) continue;
    const lay = { ...layoutOf(g, RW, r3(g.l + 2 * t)), roll: true, rollW: RW };
    if (
      best === null ||
      lay.trimPct < best.trimPct - EPS ||
      (Math.abs(lay.trimPct - best.trimPct) < EPS && lay.up > best.up)
    ) {
      best = lay;
    }
  }
  return best ?? NO_PARTITION_PIECE;
};

/** Strips × H one way, the longest strip the other. */
const extentOf = (lay: PartitionSetLayout, h: number) => {
  const across = lay.strips * h;
  const along = Math.max(0, ...lay.patterns.map((p) => p.used));
  return lay.run === "length" ? { w: across, l: along } : { w: along, l: across };
};

/**
 * One die making whole partitions, in strips as slotted ones are. `typed` partitions a die, or 0
 * for the layout's own.
 */
export const partitionSetDie = (
  pieces: PartitionSetPieces,
  trim: number,
  typed: number,
  sheet: DieRoom,
): PartitionSetLayout => {
  const t = Math.max(0, trim);
  const withDie = (lay: PartitionSetLayout, sheetW: number, sheetL: number) => {
    const die = extentOf(lay, pieces.h);
    return {
      ...lay,
      sheetW: r3(sheetW),
      sheetL: r3(sheetL),
      trimPct: partitionSetTrim(pieces, lay.sets, sheetW * sheetL),
      die: { w: r3(die.w), l: r3(die.l) },
    };
  };
  if (sheet.mode !== "roll") {
    const { w, l } = sheet;
    if (sheet.mode === "custom") {
      const lay = partitionSetsCustom(pieces, w - 2 * t, l - 2 * t, typed);
      if (!(lay.sets > 0)) return NO_PARTITION_SETS;
      const die = extentOf(lay, pieces.h);
      return withDie(lay, die.w + 2 * t, die.l + 2 * t);
    }
    const lay =
      w > 0 && l > 0
        ? partitionSetsOnSheet(pieces, w - 2 * t, l - 2 * t, typed)
        : NO_PARTITION_SETS;
    return lay.sets > 0 ? withDie(lay, w, l) : { ...NO_PARTITION_SETS, sheetW: w, sheetL: l };
  }
  const options = sheet.widths
    .filter((w) => w > 2 * t)
    .map((RW) => {
      const lay = partitionSetsCustom(pieces, RW - 2 * t, sheet.maxL - 2 * t, typed);
      const sheetL = extentOf(lay, pieces.h).l + 2 * t;
      return { ...withDie(lay, RW, sheetL), roll: true, rollW: RW };
    })
    .filter((lay) => lay.sets > 0);
  // As the slotted roll layout: the least trim (within a point), then the most partitions.
  const least = Math.min(...options.map((o) => o.trimPct));
  return (
    options
      .filter((o) => o.trimPct <= least + TRIM_TIE_PCT + EPS)
      .sort((a, b) => b.sets - a.sets || a.trimPct - b.trimPct)[0] ?? NO_PARTITION_SETS
  );
};
