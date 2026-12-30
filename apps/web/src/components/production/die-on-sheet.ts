import type { JobSheet } from "@rl-one/domain";
import { inchText, sizeInches } from "@/lib/units";

/**
 * A die cut on its sheet, worked out without React for the browser's docket
 * (docket-drawings.tsx) and the PDF (pdf/drawings.tsx): the finished size (the die, every piece
 * it cuts edge to edge), the trim round it and the sheet size, the words quotes and items use
 * (docs/quoting.md, "Finished size and sheet size"). Sizes are sixteenths; width × length.
 */
export interface DieOnSheet {
  readonly across: number;
  readonly along: number;
  readonly out: number;
  readonly sheetW: number;
  readonly sheetL: number;
  readonly finishedW: number;
  readonly finishedL: number;
  /** One piece as it lies on the sheet; null when the pieces nest, so have no plain outline. */
  readonly piece: { readonly w: number; readonly l: number } | null;
}

/**
 * A die-cut job whose docket speaks of its finished and sheet size: the item has the die's size,
 * or more than one comes off the sheet. Any other die cut is one blank, its trim part of it, and
 * keeps the 0.5″ perimeter drawn inside it.
 */
export const hasDieSheet = (sheet: JobSheet): boolean =>
  sheet.dieCut && (!!sheet.die || sheet.numberOutDeckle * sheet.numberOutChop > 1);

/** What the piece beside the sheet says on it: one of those the die cuts, or the die's number. */
export const pieceLabel = (sheet: JobSheet) => {
  const out = sheet.numberOutDeckle * sheet.numberOutChop;
  return out > 1 ? `One of ${out}` : sheet.dieRef ? `Die ${sheet.dieRef}` : "Die cut";
};

/** Rounding of sizes to the sixteenth. */
const SLACK = 2;

/**
 * The die on the sheet the job runs on; null when they do not go together as recorded: a stock
 * sheet that takes another number out, or a die bigger than its sheet.
 */
export const dieOnSheet = (sheet: JobSheet): DieOnSheet | null => {
  const board = sheet.board;
  if (!hasDieSheet(sheet) || !board) return null;
  const across = Math.max(1, sheet.numberOutDeckle);
  const along = Math.max(1, sheet.numberOutChop);
  const sheetW = board.sheetDeckle16ths;
  const sheetL = board.sheetChop16ths;
  if (sheetW <= 0 || sheetL <= 0 || board.numberUp !== across * along) return null;
  const { die, blankWidth16ths: bw, blankLength16ths: bl } = sheet;
  if (die && (die.numberOutDeckle !== across || die.numberOutChop !== along)) return null;
  if (!die && (bw <= 0 || bl <= 0)) return null;
  // With no die size on the item, the pieces side by side.
  const finishedW = die?.width16ths ?? bw * across;
  const finishedL = die?.length16ths ?? bl * along;
  if (finishedW > sheetW + SLACK || finishedL > sheetL + SLACK) return null;
  const fits = (w: number, l: number) =>
    w > 0 && l > 0 && w * across <= finishedW + SLACK && l * along <= finishedL + SLACK;
  return {
    across,
    along,
    out: across * along,
    sheetW,
    sheetL,
    finishedW,
    finishedL,
    piece: fits(bw, bl) ? { w: bw, l: bl } : fits(bl, bw) ? { w: bl, l: bw } : null,
  };
};

export interface DieSheetFact {
  readonly label: string;
  /** Null when the item doesn't say. */
  readonly value: string | null;
  readonly missing?: string;
}

const trimText = (w: number, l: number) =>
  w <= 0 && l <= 0
    ? "no trim"
    : w === l
      ? `${inchText(w)}″ trim`
      : `${inchText(w)}″ × ${inchText(l)}″ trim`;

/** The DIE CUT band's sizes, width × length; inches only, to keep the band to one line. */
export const dieSheetFacts = (sheet: JobSheet): ReadonlyArray<DieSheetFact> => {
  if (!hasDieSheet(sheet)) return [{ label: "Blank", value: "0.5″ perimeter all round" }];
  const lay = dieOnSheet(sheet);
  const w = sheet.board?.sheetDeckle16ths ?? 0;
  const l = sheet.board?.sheetChop16ths ?? 0;
  return [
    {
      label: "Finished size (W × L)",
      value: sheet.die ? sizeInches([sheet.die.width16ths, sheet.die.length16ths]) : null,
      missing: "Not on the item",
    },
    ...(w > 0 && l > 0
      ? [
          {
            label: "Sheet size (W × L)",
            value: `${sizeInches([w, l])}${
              lay && sheet.die ? ` (${trimText(w - lay.finishedW, l - lay.finishedL)})` : ""
            }`,
          },
        ]
      : []),
  ];
};

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The drawing in its own units: what to draw where, for either renderer. */
export interface DieSheetDrawing {
  readonly caption: string;
  readonly width: number;
  readonly height: number;
  readonly sheet: Box;
  readonly die: Box;
  readonly pieces: ReadonlyArray<Box>;
  /** The trim, the sheet less the die: an even-odd path. */
  readonly trim: string;
  /** Dimension lines with their end ticks. */
  readonly lines: ReadonlyArray<{
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }>;
  readonly labels: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly text: string;
    readonly rotate: boolean;
    readonly bold: boolean;
  }>;
}

const MAX_W = 290;
const MAX_H = 170;
/** Room round the sheet for a dimension line and its label. */
const PAD = 38;
/** The labels' type size, a little over the other drawings': this one prints the smallest. */
export const DIE_SHEET_TEXT = 16;
/** The least a trim edge is drawn, so it shows on a small drawing. */
const MIN_TRIM = 5;

/**
 * The sheet drawn the way the piece beside it is: length across, width down, so the flutes run
 * up both. The sheet size is marked below and on the left, the finished size above and on the
 * right. To scale, but for a trim too thin to see.
 */
export const dieSheetDrawing = (sheet: JobSheet): DieSheetDrawing | null => {
  const lay = dieOnSheet(sheet);
  if (!lay) return null;
  const k = Math.min(MAX_W / lay.sheetL, MAX_H / lay.sheetW);
  const w = lay.sheetL * k;
  const h = lay.sheetW * k;
  // Long labels need this much of each side, however narrow the sheet.
  const width = Math.max(w, 110) + 2 * PAD;
  const height = Math.max(h, 110) + 2 * PAD;
  const s: Box = { x: (width - w) / 2, y: (height - h) / 2, w, h };
  const edge = (trim: number, size: number) =>
    trim <= 0 ? 0 : Math.min(size / 4, Math.max((trim * k) / 2, MIN_TRIM));
  const mx = edge(lay.sheetL - lay.finishedL, w);
  const my = edge(lay.sheetW - lay.finishedW, h);
  const d: Box = { x: s.x + mx, y: s.y + my, w: w - 2 * mx, h: h - 2 * my };
  const cellW = d.w / lay.along;
  const cellH = d.h / lay.across;
  // A piece's share of its cell; what is left is the board between pieces.
  const pw = lay.piece ? cellW * Math.min(1, (lay.piece.l * lay.along) / lay.finishedL) : cellW;
  const ph = lay.piece ? cellH * Math.min(1, (lay.piece.w * lay.across) / lay.finishedW) : cellH;
  const pieces = Array.from({ length: lay.out }, (_, i) => ({
    x: d.x + (i % lay.along) * cellW + (cellW - pw) / 2,
    y: d.y + Math.floor(i / lay.along) * cellH + (cellH - ph) / 2,
    w: pw,
    h: ph,
  }));
  const ring = (b: Box) => `M${b.x},${b.y} H${b.x + b.w} V${b.y + b.h} H${b.x} Z`;
  const across = (b: Box, y: number) => [
    { x1: b.x, y1: y, x2: b.x + b.w, y2: y },
    { x1: b.x, y1: y - 4, x2: b.x, y2: y + 4 },
    { x1: b.x + b.w, y1: y - 4, x2: b.x + b.w, y2: y + 4 },
  ];
  const down = (b: Box, x: number) => [
    { x1: x, y1: b.y, x2: x, y2: b.y + b.h },
    { x1: x - 4, y1: b.y, x2: x + 4, y2: b.y },
    { x1: x - 4, y1: b.y + b.h, x2: x + 4, y2: b.y + b.h },
  ];
  const cx = width / 2;
  const cy = height / 2;
  // Without the die's size the pieces are what is measured.
  const inside = sheet.die ? "Finished" : lay.out > 1 ? "Pieces" : "Piece";
  const label = (x: number, y: number, text: string, rotate: boolean, bold: boolean) => ({
    x,
    y,
    text,
    rotate,
    bold,
  });
  return {
    caption: `${sheet.dieRef ? `Die ${sheet.dieRef}` : "Die"} on its sheet: ${lay.across} × ${lay.along} = ${lay.out} out`,
    width,
    height,
    sheet: s,
    die: d,
    pieces,
    trim: `${ring(s)} ${ring(d)}`,
    lines: [
      ...across(d, s.y - 9),
      ...down(d, s.x + w + 9),
      ...across(s, s.y + h + 9),
      ...down(s, s.x - 9),
    ],
    labels: [
      label(cx, s.y - 24, `${inside} ${inchText(lay.finishedL)}″`, false, true),
      label(s.x + w + 24, cy, `${inside} ${inchText(lay.finishedW)}″`, true, true),
      label(cx, s.y + h + 24, `Sheet ${inchText(lay.sheetL)}″`, false, false),
      label(s.x - 24, cy, `Sheet ${inchText(lay.sheetW)}″`, true, false),
    ],
  };
};
