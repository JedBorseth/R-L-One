import { fit, r3 } from "../shared.ts";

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

export const NO_PARTITION_PIECE: PartitionPieceLayout = {
  up: 0,
  cols: 0,
  rows: 0,
  sheetW: 0,
  sheetL: 0,
  trimPct: 0,
};

/** A piece laid either way round: inches across the sheet, then along it. */
export const partitionPieceTurns = (pw: number, pl: number) =>
  [
    [pw, pl],
    [pl, pw],
  ] as const;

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
  let best: { readonly trim: number; readonly lay: PartitionPieceLayout } | null = null;
  for (const RW of widths) {
    for (const [across, along] of partitionPieceTurns(pw, pl)) {
      const cols = Math.floor(RW / across + 1e-9);
      const rows = Math.floor(maxL / along + 1e-9);
      if (!(cols > 0 && rows > 0)) continue;
      const trim = 1 - (cols * across) / RW;
      const up = cols * rows;
      if (
        best === null ||
        trim < best.trim - 1e-9 ||
        (Math.abs(trim - best.trim) < 1e-9 && up > best.lay.up)
      ) {
        const sheetL = r3(rows * along);
        const trimPct = Math.max(0, trim * 100);
        best = {
          trim,
          lay: { up, cols, rows, sheetW: RW, sheetL, trimPct, roll: true, rollW: RW },
        };
      }
    }
  }
  return best?.lay ?? NO_PARTITION_PIECE;
};

/** One way round on the sheet, and the sheet cut down to it. */
type Turn = Pick<PartitionPieceLayout, "up" | "cols" | "rows"> & {
  readonly sheet: NonNullable<PartitionPieceLayout["custom"]>;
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
    return { ...NO_PARTITION_PIECE, sheetW: SW, sheetL: SL };
  }
  const [a, b] = partitionPieceTurns(pw, pl).map(([across, along]) => {
    const cols = fit(SW, across);
    const rows = fit(SL, along);
    const sheet = { sheetW: r3(cols * across), sheetL: r3(rows * along) };
    return { up: cols * rows, cols, rows, sheet };
  }) as [Turn, Turn];
  const { up, cols, rows, sheet: custom } = b.up > a.up ? b : a;
  const sheetW = mode === "custom" ? custom.sheetW : SW;
  const sheetL = mode === "custom" ? custom.sheetL : SL;
  const area = sheetW * sheetL;
  return {
    up,
    cols,
    rows,
    sheetW,
    sheetL,
    custom,
    stock: { sheetW: SW, sheetL: SL },
    trimPct: up > 0 && area > 0 ? Math.max(0, (1 - (up * pw * pl) / area) * 100) : 0,
  };
};
