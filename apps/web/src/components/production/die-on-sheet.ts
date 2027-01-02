import { inchesText, type JobSheet, partitionSheetPlan } from "@rl-one/domain";
import { inchText, sizeInches } from "@/lib/units";

/**
 * A die cut on its sheet, worked out without React for the browser's docket
 * (docket-drawings.tsx) and the PDF (pdf/drawings.tsx): the finished size (the die, every piece
 * it cuts edge to edge), the trim round it and the sheet size (docs/quoting.md, "Finished size
 * and sheet size"). The docket calls the finished size the die size, as the floor does. Sizes
 * are sixteenths; width × length.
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

/** What a piece drawn on its own says on it: that it is one piece, or the die's number. */
export const pieceLabel = (sheet: JobSheet) => {
  const out = sheet.numberOutDeckle * sheet.numberOutChop;
  return out > 1 ? "One piece" : sheet.dieRef ? `Die ${sheet.dieRef}` : "Die cut";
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

/** The die in the DIE CUT band, with how many it cuts when the item has its size. */
export const dieText = (sheet: JobSheet): string =>
  sheet.dieRef && sheet.die
    ? `${sheet.dieRef}, ${sheet.die.numberOutDeckle * sheet.die.numberOutChop} out`
    : sheet.dieRef;

/**
 * The size of a partition's dies, which it keeps with the sheets they cut: one for whole
 * partitions, or one for each piece. Null for anything else, and for one cut without a die.
 */
const partitionDieText = (sheet: JobSheet): string | null => {
  const dies = (sheet.partition?.sheets ?? []).flatMap((x) =>
    x.dieWidthIn !== null && x.dieLengthIn !== null
      ? [{ label: x.label, size: `${inchesText(x.dieWidthIn)} × ${inchesText(x.dieLengthIn)}″` }]
      : [],
  );
  return dies.length === 0
    ? null
    : dies.length === 1
      ? dies[0]!.size
      : dies.map((d) => `${d.label.toLowerCase()} ${d.size}`).join(", ");
};

/** The DIE CUT band's sizes, width × length; inches only, to keep the band to one line. */
export const dieSheetFacts = (sheet: JobSheet): ReadonlyArray<DieSheetFact> => {
  const partitionDie = partitionDieText(sheet);
  if (!hasDieSheet(sheet) && partitionDie === null)
    return [{ label: "Blank", value: "0.5″ perimeter all round" }];
  const lay = dieOnSheet(sheet);
  const w = sheet.board?.sheetDeckle16ths ?? 0;
  const l = sheet.board?.sheetChop16ths ?? 0;
  return [
    {
      label: "Die size (W × L)",
      value: sheet.die ? sizeInches([sheet.die.width16ths, sheet.die.length16ths]) : partitionDie,
      missing: "Not on the item",
    },
    ...(w > 0 && l > 0
      ? [
          {
            // The trim, known only with the die's size, sits in the label to keep to one line.
            label:
              lay && sheet.die
                ? `Sheet size (${trimText(w - lay.finishedW, l - lay.finishedL)})`
                : "Sheet size (W × L)",
            value: sizeInches([w, l]),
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

/** An entry of a sheet's key, its text centred on `x`, `y`. */
export interface DieSheetKey {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  /** A patch drawn as its pieces are, before the text; null when every piece is the one kind. */
  readonly swatch: (Box & { readonly shaded: boolean }) | null;
}

/** The drawing in its own units: what to draw where, for either renderer. */
export interface DieSheetDrawing {
  readonly caption: string;
  readonly width: number;
  readonly height: number;
  readonly sheet: Box;
  /** Null on a sheet cut without a die. */
  readonly die: Box | null;
  readonly pieces: ReadonlyArray<Box>;
  /** The pieces to shade, telling a partition's long pieces from its short ones. */
  readonly shaded: ReadonlyArray<Box>;
  /** What a partition's piece is, written in the first of each kind that has room. */
  readonly names: ReadonlyArray<{ readonly x: number; readonly y: number; readonly text: string }>;
  /** What the pieces are, under the sheet, when a name has no room in its piece. */
  readonly key: ReadonlyArray<DieSheetKey>;
  /** One piece's size, written in the first when several come out and it has room. */
  readonly pieceNote: {
    readonly x: number;
    readonly y: number;
    readonly text: string;
    readonly size: string;
  } | null;
  /** The trim, the sheet less the die: an even-odd path; empty without a die. */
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

/** How dark a partition's long pieces are, over the board. */
export const LONG_SHADE = 0.22;

const MAX_W = 290;
const MAX_H = 170;
/** Room round the sheet for a dimension line and its label. */
const PAD = 38;
/** The labels' type size, a little over the other drawings': this one prints the smallest. */
export const DIE_SHEET_TEXT = 16;
/** The least a trim edge is drawn, so it shows on a small drawing. */
const MIN_TRIM = 5;

/**
 * The sheet drawn the way any blank on the docket is: length across, width down, flutes up it.
 * It takes the place of the piece's own drawing, which read as the die beside a smaller one, so
 * one piece's size is written in the first piece. The sheet size is marked below and on the left, the finished size above and on the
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
  const first = pieces[0];
  const pieceNote =
    lay.piece && lay.out > 1 && first && first.w >= 84 && first.h >= 44
      ? {
          x: first.x + first.w / 2,
          y: first.y + 14,
          text: "One piece",
          size: `${inchText(lay.piece.w)}″ × ${inchText(lay.piece.l)}″`,
        }
      : null;
  // Without the die's size the pieces are what is measured.
  const inside = sheet.die ? "Die" : lay.out > 1 ? "Pieces" : "Piece";
  return {
    caption: `${sheet.dieRef ? `Die ${sheet.dieRef}` : "Die"} on its sheet: ${lay.across} × ${lay.along} = ${lay.out} out`,
    width,
    height,
    sheet: s,
    die: d,
    pieces,
    shaded: [],
    names: [],
    key: [],
    pieceNote,
    trim: trimOf(s, d),
    ...measures(
      s,
      { w: inchText(lay.sheetW), l: inchText(lay.sheetL) },
      { box: d, name: inside, w: inchText(lay.finishedW), l: inchText(lay.finishedL) },
    ),
  };
};

const ring = (b: Box) => `M${b.x},${b.y} H${b.x + b.w} V${b.y + b.h} H${b.x} Z`;
/** The sheet less its die, an even-odd path. */
const trimOf = (sheet: Box, die: Box) => `${ring(sheet)} ${ring(die)}`;

/** The sheet's size below and on the left, and what is cut from it above and on the right. */
const measures = (
  s: Box,
  size: { readonly w: string; readonly l: string },
  inner: {
    readonly box: Box;
    readonly name: string;
    readonly w: string;
    readonly l: string;
  } | null,
): Pick<DieSheetDrawing, "lines" | "labels"> => {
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
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const label = (x: number, y: number, text: string, rotate: boolean, bold: boolean) => ({
    x,
    y,
    text,
    rotate,
    bold,
  });
  return {
    lines: [
      ...(inner ? [...across(inner.box, s.y - 9), ...down(inner.box, s.x + s.w + 9)] : []),
      ...across(s, s.y + s.h + 9),
      ...down(s, s.x - 9),
    ],
    labels: [
      ...(inner
        ? [
            label(cx, s.y - 24, `${inner.name} ${inner.l}″`, false, true),
            label(s.x + s.w + 24, cy, `${inner.name} ${inner.w}″`, true, true),
          ]
        : []),
      label(cx, s.y + s.h + 24, `Sheet ${size.l}″`, false, false),
      label(s.x - 24, cy, `Sheet ${size.w}″`, true, false),
    ],
  };
};

/** The most one of two sheets takes: they stand one above the other, in the room of one. */
const TWO_MAX_W = 200;
const TWO_MAX_H = 110;
/** What fits "Short" in a piece. */
const NAME_W = 36;
const NAME_H = 18;

/** The row a key takes under a sheet, its type, and a letter of it. */
const KEY_ROW = 28;
export const KEY_TEXT = 19;
const KEY_LETTER = KEY_TEXT * 0.56;
const SWATCH = 14;

/** A key under a sheet `width` wide, in the row that starts at `top`. */
const keyOf = (
  entries: ReadonlyArray<{ readonly text: string; readonly shaded: boolean | null }>,
  width: number,
  top: number,
): ReadonlyArray<DieSheetKey> => {
  const gap = 18;
  const y = top + KEY_ROW / 2 - 3;
  const sized = entries.map((e) => ({
    ...e,
    patch: e.shaded === null ? 0 : SWATCH + 5,
    letters: e.text.length * KEY_LETTER,
  }));
  const all = sized.reduce((sum, e) => sum + e.patch + e.letters, gap * (sized.length - 1));
  let x = (width - all) / 2;
  return sized.map(({ text, shaded, patch, letters }) => {
    const at = x;
    x += patch + letters + gap;
    return {
      x: at + patch + letters / 2,
      y,
      text,
      swatch: shaded === null ? null : { x: at, y: y - SWATCH / 2, w: SWATCH, h: SWATCH, shaded },
    };
  });
};

export type FluteDirection = "vertical" | "horizontal";

/**
 * Which way the flutes run on a partition's piece drawn on its own, its length across and its
 * height up: up it, unless its sheet has the pieces turned. Board's flutes run across the sheet's
 * width, whatever is cut from it, so the sheet's layout says it, and both drawings agree.
 */
export const partitionFlute = (sheet: JobSheet, kind: "long" | "short"): FluteDirection => {
  const p = sheet.partition;
  const size = p?.pieces.find((x) => x.key === kind);
  const on = p?.sheets.find((s) => s.key === "set" || s.key === kind);
  const laid = p && on && partitionSheetPlan(p, on)?.pieces.find((piece) => piece.key === kind);
  if (!size || !laid) return "vertical";
  return Math.abs(laid.w - size.heightIn) <= Math.abs(laid.w - size.lengthIn)
    ? "vertical"
    : "horizontal";
};

/** Room on a side of the sheet with nothing measured on it. */
const BARE = 6;

/**
 * A partition's sheets with every piece where it is cut, drawn the same way: one of whole
 * partitions, its long pieces shaded, or one for each kind of piece. A sheet whose pieces do not
 * fit as the item lists them is left out.
 */
export const partitionSheetDrawings = (sheet: JobSheet): ReadonlyArray<DieSheetDrawing> => {
  const p = sheet.partition;
  if (!p) return [];
  return p.sheets.flatMap((on) => {
    const plan = partitionSheetPlan(p, on);
    if (!plan) return [];
    const [maxW, maxH] = p.sheets.length > 1 ? [TWO_MAX_W, TWO_MAX_H] : [MAX_W, MAX_H];
    const k = Math.min(maxW / on.lengthIn, maxH / on.widthIn);
    const w = on.lengthIn * k;
    const h = on.widthIn * k;
    const boxW = Math.max(w, 110);
    const boxH = Math.max(h, 110);
    const far = plan.die ? PAD : BARE;
    const s: Box = { x: PAD + (boxW - w) / 2, y: far + (boxH - h) / 2, w, h };
    // The sheet's length runs across the drawing, its width down.
    const at = (b: { x: number; y: number; w: number; l: number }): Box => ({
      x: s.x + b.y * k,
      y: s.y + b.x * k,
      w: b.l * k,
      h: b.w * k,
    });
    const die = plan.die && at(plan.die);
    const sets = on.key === "set";
    const names = (["long", "short"] as const).flatMap((key) => {
      const first = plan.pieces.find((x) => x.key === key);
      const b = first && at(first);
      return b && b.w >= NAME_W && b.h >= NAME_H
        ? [{ x: b.x + b.w / 2, y: b.y + b.h / 2, text: key === "long" ? "Long" : "Short" }]
        : [];
    });
    // A name with no room in its piece is told under the sheet instead.
    const kinds = new Set(plan.pieces.map((x) => x.key));
    const unnamed = names.length < kinds.size;
    const key = !unnamed
      ? []
      : sets
        ? [
            { text: "Long", shaded: true },
            { text: "Short", shaded: false },
          ]
        : [{ text: on.label, shaded: null }];
    const noun = sets ? (on.up === 1 ? "partition" : "partitions") : on.label.toLowerCase();
    return [
      {
        caption: `${on.up} ${noun} a sheet${sets ? ", long pieces shaded" : ""}`,
        width: PAD + boxW + far,
        height: PAD + boxH + far + (key.length > 0 ? KEY_ROW : 0),
        sheet: s,
        die,
        pieces: plan.pieces.map(at),
        shaded: sets ? plan.pieces.filter((x) => x.key === "long").map(at) : [],
        names,
        key: keyOf(key, PAD + boxW + far, PAD + boxH + far),
        pieceNote: null,
        trim: die ? trimOf(s, die) : "",
        ...measures(
          s,
          { w: inchesText(on.widthIn), l: inchesText(on.lengthIn) },
          die && plan.die
            ? { box: die, name: "Die", w: inchesText(plan.die.w), l: inchesText(plan.die.l) }
            : null,
        ),
      },
    ];
  });
};

/** A drawing moved within its figure. */
const moved = (d: DieSheetDrawing, dx: number, dy: number): DieSheetDrawing => {
  const shift = <A extends { readonly x: number; readonly y: number }>(a: A): A => ({
    ...a,
    x: a.x + dx,
    y: a.y + dy,
  });
  const sheet = shift(d.sheet);
  const die = d.die && shift(d.die);
  return {
    ...d,
    sheet,
    die,
    pieces: d.pieces.map(shift),
    shaded: d.shaded.map(shift),
    names: d.names.map(shift),
    key: d.key.map((k) => ({ ...shift(k), swatch: k.swatch && shift(k.swatch) })),
    pieceNote: d.pieceNote && shift(d.pieceNote),
    trim: die ? trimOf(sheet, die) : "",
    lines: d.lines.map((n) => ({ x1: n.x1 + dx, y1: n.y1 + dy, x2: n.x2 + dx, y2: n.y2 + dy })),
    labels: d.labels.map(shift),
  };
};

/**
 * Drawings one above the other in one figure. Their measurements are moved, not a group drawn
 * from them: react-pdf doesn't clip to an outline defined inside a group, so the flutes ran on.
 */
export const stackDrawings = (all: ReadonlyArray<DieSheetDrawing>) => {
  // No narrower than the flute mark under it takes, when it shares the row with wide pieces.
  const tall = all.reduce((sum, d) => sum + d.height, 0);
  const width = Math.max(tall * 0.85, ...all.map((d) => d.width));
  let height = 0;
  const drawings = all.map((d) => {
    const at = moved(d, (width - d.width) / 2, height);
    height += d.height;
    return at;
  });
  return { width, height, drawings, caption: all.map((d) => d.caption).join("; ") };
};
