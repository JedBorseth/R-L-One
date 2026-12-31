import { type DocketType, type JobSheet, NO_BLANK_TEXT, NO_PIECES_TEXT } from "@rl-one/domain";
import { isKit, type ProductShape } from "@/components/production/docket-facts";

/**
 * How a slotted box's blank lies flat, worked out without React for the browser's docket
 * (docket-drawings.tsx) and the PDF (pdf/drawings.tsx). Sizes are sixteenths; `v` runs across
 * the blank (its width) and `x` along it, both in the order the item's scores are kept.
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

/** The score lines between parts, from the start of the side. */
export const scoreLines = (parts: ReadonlyArray<number>, size: number) => {
  const out: Array<number> = [];
  let at = 0;
  for (const p of parts.slice(0, -1)) {
    at += p;
    out.push(Math.min(at, size));
  }
  return out;
};

export interface SlottedGeometry {
  readonly blankWidth: number;
  readonly blankLength: number;
  readonly cross: ReadonlyArray<number>;
  readonly mill: ReadonlyArray<number>;
  /** The glue flap's width along the blank, 0 with none on the item. */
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
 * The blank of a slotted box, null when its scores are not on the item or don't add up to it: a
 * plain rectangle is then all there is to draw. Two mill scores are a half-slotted box, one flap
 * and the depth, whichever way round they are kept; three are flap, depth, flap; with more, the
 * first and last are the flaps and the others are scores across the body.
 */
export const slottedGeometry = (sheet: JobSheet): SlottedGeometry | null => {
  const blankLength = sheet.blankLength16ths;
  const blankWidth = sheet.blankWidth16ths;
  const cross = usableParts(sheet.crossScores16ths, blankLength);
  const mill = usableParts(sheet.millScores16ths, blankWidth);
  if (cross.length < 2 || mill.length < 2) return null;
  // Glue flap, then four panels (two on one piece of a two-piece box): the first part is the
  // glue flap when it is narrower than every panel.
  const twoPiece = sheet.piecesPerBox === 2;
  const hasGlue =
    cross.length === (twoPiece ? 3 : 5) && (cross[0] ?? 0) < Math.min(...cross.slice(1));
  const glue = hasGlue ? (cross[0] ?? 0) : 0;
  const millLines = scoreLines(mill, blankWidth);
  const crossLines = scoreLines(cross, blankLength);
  const first = millLines[0] ?? 0;
  const last = millLines[millLines.length - 1] ?? blankWidth;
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

/** The flaps' extents across the blank: two on a regular slotted box, one on a half-slotted. */
export const flapsOf = (g: SlottedGeometry): ReadonlyArray<{ from: number; to: number }> =>
  [
    { from: 0, to: g.bodyFrom },
    { from: g.bodyTo, to: g.blankWidth },
  ].filter((f) => f.to > f.from);

/** A box with no top flaps: its scores say so, or its style or description does. */
export const isHalfSlotted = (sheet: JobSheet): boolean => {
  if (sheet.dieCut) return false;
  const g = slottedGeometry(sheet);
  if (g) return flapsOf(g).length === 1;
  return (
    /^0?200\b/.test(sheet.styleNo ?? "") ||
    HALF_SLOTTED.test(`${sheet.styleDescription} ${sheet.description}`)
  );
};

/** The outline, glue flap tapered, as [x, v] points. */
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

/** What the flat drawing of a slotted blank says under it. */
export const slottedCaption = (sheet: JobSheet, g: SlottedGeometry, sleeve: boolean) =>
  sleeve
    ? "Outer blank, printed side up, inner sleeve glued to the back"
    : sheet.piecesPerBox === 2
      ? `One piece, printed side up: make ${sheet.piecesPerBox} for each box`
      : flapsOf(g).length === 1
        ? "Half-slotted blank, printed side up: flaps on one side only"
        : "Blank, printed side up: scores dashed, slots cut";

/** What a blank drawn as a plain rectangle says in it: why it has no scores or slots. */
export const plainBlankNote = (sheet: JobSheet): string =>
  sheet.millScores16ths.length > 0 || sheet.crossScores16ths.length > 0
    ? "Scores don't fit this blank: see the CAD"
    : "No scores on the item: see the CAD";

/** What the docket says where its drawing would be when the item has nothing to draw. */
export const MISSING = {
  pieces: {
    text: NO_PIECES_TEXT,
    note: "Its cells, slots and sheets are not known. Ask the office before cutting.",
  },
  blank: { text: NO_BLANK_TEXT, note: "Ask the office for the size before cutting." },
} as const;

/**
 * Whether the drawing of the piece is missing: a partition with no piece list, or a piece with no
 * size of its own. Never drawn from a stand-in size.
 */
export const missingDrawing = (
  sheet: JobSheet,
  docket: DocketType,
  shape: ProductShape,
): keyof typeof MISSING | null => {
  if (sheet.gaps.includes("pieces")) return "pieces";
  if (docket === "labour" || shape === "partition" || isKit(sheet)) return null;
  const flat = shape === "flat";
  const w = sheet.blankWidth16ths || (flat ? sheet.width16ths : 0);
  const l = sheet.blankLength16ths || (flat ? sheet.length16ths : 0);
  return w > 0 && l > 0 ? null : "blank";
};

export interface SheetSplit {
  readonly across: number;
  readonly down: number;
  /** One piece as it lies on the sheet. */
  readonly w: number;
  readonly l: number;
}

/** Rounding of sizes to the sixteenth. */
const SLACK = 2;

/**
 * How the pieces lie on the board sheet: `up` of them, across its width and down its length. An
 * item from the old system often keeps only how many ("1 × 30"), so when the split on file does
 * not fit the sheet, the one split that does is used, turned too for a flat piece, which may lie
 * either way. Null when the piece has no size, or none or several splits fit: then only the total
 * is known, and no layout is drawn.
 */
export const sheetSplit = (sheet: JobSheet): SheetSplit | null => {
  const board = sheet.board;
  if (!board || board.sheetDeckle16ths <= 0 || board.sheetChop16ths <= 0) return null;
  const deckle = board.sheetDeckle16ths + SLACK;
  const chop = board.sheetChop16ths + SLACK;
  const up = Math.max(1, board.numberUp);
  const flat = sheet.depth16ths <= 0;
  // A pad with no blank on the item is its own size.
  const w = sheet.blankWidth16ths || (flat ? sheet.width16ths : 0);
  const l = sheet.blankLength16ths || (flat ? sheet.length16ths : 0);
  if (w <= 0 || l <= 0) return null;
  const across = Math.max(1, sheet.numberOutDeckle);
  const down = Math.max(1, sheet.numberOutChop);
  if (across * down === up && across * w <= deckle && down * l <= chop) {
    return { across, down, w, l };
  }
  const turned = (flat || sheet.dieCut) && w !== l;
  const found: Array<SheetSplit> = [];
  for (const [pw, pl] of turned ? [[w, l] as const, [l, w] as const] : [[w, l] as const]) {
    for (let a = 1; a * pw <= deckle && a <= up; a++) {
      const d = up / a;
      if (Number.isInteger(d) && d * pl <= chop) found.push({ across: a, down: d, w: pw, l: pl });
    }
  }
  return found.length === 1 ? (found[0] ?? null) : null;
};
