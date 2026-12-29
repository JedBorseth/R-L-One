/**
 * Sheet layouts for partition pieces (rl-erp partition.js rounds 17 and 18). Pieces are cut on
 * common lines (no gaps between them), so the number up is whole pieces across × along.
 */

export interface PartitionPieceLayout {
  /** Pieces per sheet (0 = does not fit). */
  readonly up: number;
  readonly cols: number;
  readonly rows: number;
  /** The sheet cut from, inches. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** Sheet area not used by pieces, %. */
  readonly trimPct: number;
  /** Chipboard off the roll: the roll width used. */
  readonly roll?: boolean;
  readonly rollW?: number;
  /** Stock / custom layouts: the no-trim sheet and the stock sheet. */
  readonly custom?: { readonly sheetW: number; readonly sheetL: number };
  readonly stock?: { readonly sheetW: number; readonly sheetL: number };
  /** Die cut (Trello card 121): the die's size inside the sheet's trim, inches. */
  readonly die?: { readonly w: number; readonly l: number };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Round 18: a piece laid across a roll width, picking the least trim of `widths` (or the one
 * chosen), and the sheet length is whole pieces up to `maxL`, so trim is only across the width.
 * Ties go to the most pieces up.
 */
export const partitionRollLayout = (
  pw: number,
  pl: number,
  widths: ReadonlyArray<number>,
  maxL: number,
): PartitionPieceLayout => {
  let best: {
    up: number;
    cols: number;
    rows: number;
    sheetW: number;
    sheetL: number;
    trim: number;
    rollW: number;
  } | null = null;
  for (const RW of widths) {
    for (const [across, along] of [
      [pw, pl],
      [pl, pw],
    ] as const) {
      const cols = Math.floor(RW / across + 1e-9);
      const rows = Math.floor(maxL / along + 1e-9);
      if (!(cols > 0 && rows > 0)) continue;
      const trim = 1 - (cols * across) / RW;
      const up = cols * rows;
      if (
        best === null ||
        trim < best.trim - 1e-9 ||
        (Math.abs(trim - best.trim) < 1e-9 && up > best.up)
      ) {
        best = { up, cols, rows, sheetW: RW, sheetL: r3(rows * along), trim, rollW: RW };
      }
    }
  }
  if (best === null) return { up: 0, cols: 0, rows: 0, sheetW: 0, sheetL: 0, trimPct: 0 };
  return {
    up: best.up,
    cols: best.cols,
    rows: best.rows,
    sheetW: best.sheetW,
    sheetL: best.sheetL,
    trimPct: Math.max(0, best.trim * 100),
    roll: true,
    rollW: best.rollW,
  };
};

/**
 * Round 17: one piece type on a stock sheet, in the orientation that fits more; 'custom'
 * shrinks the sheet to the pieces (no trim).
 */
export const partitionSheetLayout = (
  pw: number,
  pl: number,
  SW: number,
  SL: number,
  mode: "stock" | "custom",
): PartitionPieceLayout => {
  if (!(pw > 0 && pl > 0 && SW > 0 && SL > 0)) {
    return { up: 0, cols: 0, rows: 0, sheetW: SW, sheetL: SL, trimPct: 0 };
  }
  const fit = (span: number, p: number) => Math.max(0, Math.floor(span / p + 1e-9));
  const a = { cols: fit(SW, pw), rows: fit(SL, pl), cw: pw, rl: pl };
  const b = { cols: fit(SW, pl), rows: fit(SL, pw), cw: pl, rl: pw };
  const best = b.cols * b.rows > a.cols * a.rows ? b : a;
  const up = best.cols * best.rows;
  const custom = { sheetW: r3(best.cols * best.cw), sheetL: r3(best.rows * best.rl) };
  const sheetW = mode === "custom" ? custom.sheetW : SW;
  const sheetL = mode === "custom" ? custom.sheetL : SL;
  const area = sheetW * sheetL;
  return {
    up,
    cols: best.cols,
    rows: best.rows,
    sheetW,
    sheetL,
    custom,
    stock: { sheetW: SW, sheetL: SL },
    trimPct: up > 0 && area > 0 ? Math.max(0, (1 - (up * pw * pl) / area) * 100) : 0,
  };
};
