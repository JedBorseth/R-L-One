import { type DocketType, type JobSheet, NO_BLANK_TEXT, NO_PIECES_TEXT } from "@rl-one/domain";
import { isKit, type ProductShape } from "@/components/production/docket-facts";

/**
 * How a slotted box's blank lies flat. Sizes are sixteenths; `v` runs across the blank (its
 * width) and `x` along it, both in the order the item's scores are kept.
 */

const sum = (parts: ReadonlyArray<number>) => parts.reduce((a, b) => a + b, 0);

/** A blank's parts along one side, when they are real parts of it: more than one, adding up. */
export const usableParts = (parts: ReadonlyArray<number>, size: number) =>
  parts.length > 1 &&
  size > 0 &&
  parts.every((p) => p > 0) &&
  // Scores rounded to the sixteenth each can miss the blank by a little together.
  Math.abs(sum(parts) - size) <= Math.max(2, parts.length)
    ? parts
    : [];

export const scoreLines = (parts: ReadonlyArray<number>, size: number) =>
  parts.slice(0, -1).map((_, i) => Math.min(sum(parts.slice(0, i + 1)), size));

export interface SlottedGeometry {
  readonly blankWidth: number;
  readonly blankLength: number;
  readonly cross: ReadonlyArray<number>;
  readonly mill: ReadonlyArray<number>;
  readonly glue: number;
  /** The body (the box's depth) across the blank. A flap runs from it to each side it has one. */
  readonly bodyFrom: number;
  readonly bodyTo: number;
  /** Every mill score line: where the flaps fold, and any extra score across the body. */
  readonly millLines: ReadonlyArray<number>;
  /** The lines between panels: scored down the body, slotted through the flaps. */
  readonly panelLines: ReadonlyArray<number>;
}

/** "HSC 24 × 18 × 12", "half slotted carton", style 200: flaps on one side, the other open. */
const HALF_SLOTTED = /\bHSC\b|\bhalf[\s-]*slotted\b/i;

/**
 * Null when the scores are not on the item or don't add up to the blank: a plain rectangle is then
 * all there is to draw. Two mill scores are a half-slotted box, one flap and the depth, whichever
 * way round they are kept; with more, the first and last are the flaps.
 */
export const slottedGeometry = (sheet: JobSheet): SlottedGeometry | null => {
  const blankLength = sheet.blankLength16ths;
  const blankWidth = sheet.blankWidth16ths;
  const cross = usableParts(sheet.crossScores16ths, blankLength);
  const mill = usableParts(sheet.millScores16ths, blankWidth);
  if (cross.length < 2 || mill.length < 2) return null;
  // Glue flap, then four panels (two on one piece of a two-piece box).
  const twoPiece = sheet.piecesPerBox === 2;
  const hasGlue =
    cross.length === (twoPiece ? 3 : 5) && (cross[0] ?? 0) < Math.min(...cross.slice(1));
  const glue = hasGlue ? (cross[0] ?? 0) : 0;
  const millLines = scoreLines(mill, blankWidth);
  const crossLines = scoreLines(cross, blankLength);
  const first = millLines[0] ?? 0;
  const last = millLines.at(-1) ?? blankWidth;
  const depth = sheet.depth16ths;
  const bodyFirst =
    mill.length === 2 && Math.abs((mill[0] ?? 0) - depth) < Math.abs((mill[1] ?? 0) - depth);
  const [bodyFrom, bodyTo] =
    mill.length > 2 ? [first, last] : bodyFirst ? [0, first] : [first, blankWidth];
  return {
    blankWidth,
    blankLength,
    cross,
    mill,
    glue,
    bodyFrom,
    bodyTo,
    millLines,
    panelLines: hasGlue ? crossLines.slice(1) : crossLines,
  };
};

export const flapsOf = (g: SlottedGeometry): ReadonlyArray<{ from: number; to: number }> =>
  [
    { from: 0, to: g.bodyFrom },
    { from: g.bodyTo, to: g.blankWidth },
  ].filter((f) => f.to > f.from);

export const isHalfSlotted = (sheet: JobSheet): boolean => {
  if (sheet.dieCut) return false;
  const g = slottedGeometry(sheet);
  if (g) return flapsOf(g).length === 1;
  return (
    /^0?200\b/.test(sheet.styleNo ?? "") ||
    HALF_SLOTTED.test(`${sheet.styleDescription} ${sheet.description}`)
  );
};

export const slottedOutline = (
  g: SlottedGeometry,
): ReadonlyArray<readonly [x: number, v: number]> => {
  const { blankLength: bl, blankWidth: bw, glue, bodyFrom, bodyTo } = g;
  if (glue <= 0) {
    return [
      [0, 0],
      [bl, 0],
      [bl, bw],
      [0, bw],
    ];
  }
  const taper = Math.min(glue * 0.7, (bodyTo - bodyFrom) * 0.15);
  return [
    [glue, 0],
    [bl, 0],
    [bl, bw],
    [glue, bw],
    [glue, bodyTo],
    [0, bodyTo - taper],
    [0, bodyFrom + taper],
    [glue, bodyFrom],
  ];
};

export const slottedCaption = (sheet: JobSheet, g: SlottedGeometry, sleeve: boolean) =>
  sleeve
    ? "Outer blank, printed side up, inner sleeve glued to the back"
    : sheet.piecesPerBox === 2
      ? `One piece, printed side up: make ${sheet.piecesPerBox} for each box`
      : flapsOf(g).length === 1
        ? "Half-slotted blank, printed side up: flaps on one side only"
        : "Blank, printed side up: scores dashed, slots cut";

/** Why a blank drawn as a plain rectangle has no scores or slots. */
export const plainBlankNote = (sheet: JobSheet): string =>
  sheet.millScores16ths.length > 0 || sheet.crossScores16ths.length > 0
    ? "Scores don't fit this blank: see the CAD"
    : "No scores on the item: see the CAD";

/** A piece's size flat: its blank, or for a pad with none on the item, its own. */
const pieceSize = (sheet: JobSheet, flat: boolean) => ({
  w: sheet.blankWidth16ths || (flat ? sheet.width16ths : 0),
  l: sheet.blankLength16ths || (flat ? sheet.length16ths : 0),
});

export const MISSING = {
  pieces: {
    text: NO_PIECES_TEXT,
    note: "Its cells, slots and sheets are not known. Ask the office before cutting.",
  },
  blank: { text: NO_BLANK_TEXT, note: "Ask the office for the size before cutting." },
} as const;

/** Whether the drawing of the piece is missing. Never drawn from a stand-in size. */
export const missingDrawing = (
  sheet: JobSheet,
  docket: DocketType,
  shape: ProductShape,
): keyof typeof MISSING | null => {
  if (sheet.gaps.includes("pieces")) return "pieces";
  if (docket === "labour" || shape === "partition" || isKit(sheet)) return null;
  const { w, l } = pieceSize(sheet, shape === "flat");
  return w > 0 && l > 0 ? null : "blank";
};

interface SheetSplit {
  readonly across: number;
  readonly down: number;
  readonly w: number;
  readonly l: number;
}

/** Rounding of sizes to the sixteenth. */
const SLACK = 2;

/**
 * How the pieces lie on the board sheet. An item from the old system often keeps only how many
 * ("1 × 30"), so when the split on file does not fit the sheet, the one split that does is used,
 * turned too for a flat piece. Null when none or several fit: then only the total is known.
 */
export const sheetSplit = (sheet: JobSheet): SheetSplit | null => {
  const board = sheet.board;
  if (!board || board.sheetDeckle16ths <= 0 || board.sheetChop16ths <= 0) return null;
  const deckle = board.sheetDeckle16ths + SLACK;
  const chop = board.sheetChop16ths + SLACK;
  const up = Math.max(1, board.numberUp);
  const flat = sheet.depth16ths <= 0;
  const { w, l } = pieceSize(sheet, flat);
  if (w <= 0 || l <= 0) return null;
  const across = Math.max(1, sheet.numberOutDeckle);
  const down = Math.max(1, sheet.numberOutChop);
  if (across * down === up && across * w <= deckle && down * l <= chop) {
    return { across, down, w, l };
  }
  const found: Array<SheetSplit> = [];
  const lies = [{ w, l }];
  if ((flat || sheet.dieCut) && w !== l) lies.push({ w: l, l: w });
  for (const piece of lies) {
    for (let a = 1; a * piece.w <= deckle && a <= up; a++) {
      const d = up / a;
      if (Number.isInteger(d) && d * piece.l <= chop) found.push({ across: a, down: d, ...piece });
    }
  }
  return found.length === 1 ? (found[0] ?? null) : null;
};
