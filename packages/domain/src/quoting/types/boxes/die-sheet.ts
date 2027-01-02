import { dimsText, inchesText, isRecord, num, numOr } from "../../common.ts";
import { SHEET_SLACK_IN } from "../../over-layout.ts";

/**
 * How a die and its sheet are sized (docs/quoting.md, "Finished size and sheet size"). The
 * **finished size** is the die: every piece it cuts in one stroke, edge to edge. The **sheet size**
 * is what is bought and run: that and the trim.
 */
export interface DieSheet {
  /** Pieces each way; their product is the number out. */
  readonly across: number;
  readonly along: number;
  /** The pieces' length runs across the sheet's width. */
  readonly turned?: true;
  /** Inches, typed for a die whose pieces nest or are spaced apart. null = worked out. */
  readonly finishedW: number | null;
  readonly finishedL: number | null;
  /** Inches, both sides together. */
  readonly trimW: number;
  readonly trimL: number;
}

export interface DieSheetLayout {
  readonly out: number;
  readonly across: number;
  readonly along: number;
  readonly turned: boolean;
  /** As it lies on the sheet. */
  readonly pieceW: number;
  readonly pieceL: number;
  readonly finishedW: number;
  readonly finishedL: number;
  /** So it can be smaller than the pieces side by side. */
  readonly typed: boolean;
  readonly trimW: number;
  readonly trimL: number;
  readonly sheetW: number;
  readonly sheetL: number;
}

/** Inches, both sides together. */
const DIE_TRIM_IN = 1;

const MAX_OUT = 200;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

export const newDieSheet = (trim: number = DIE_TRIM_IN): DieSheet => ({
  across: 1,
  along: 1,
  finishedW: null,
  finishedL: null,
  trimW: trim,
  trimL: trim,
});

const outOf = (v: unknown) => Math.min(MAX_OUT, Math.max(1, Math.round(numOr(v, 1)) || 1));

/** Undefined on a quote saved before there were any. */
export const readDieSheet = (raw: unknown, trim = DIE_TRIM_IN): DieSheet | undefined => {
  if (!isRecord(raw)) return undefined;
  const typed = (v: unknown) => (num(v) > 0 ? num(v) : null);
  return {
    across: outOf(raw.across),
    along: outOf(raw.along),
    ...(raw.turned === true ? { turned: true as const } : {}),
    finishedW: typed(raw.finishedW),
    finishedL: typed(raw.finishedL),
    trimW: Math.max(0, numOr(raw.trimW, trim)),
    trimL: Math.max(0, numOr(raw.trimL, trim)),
  };
};

export const numberOutOf = (sheet: DieSheet): number => sheet.across * sheet.along;

export const dieSheetLayout = (
  sheet: DieSheet,
  piece: { readonly w: number; readonly l: number },
  gutter = 0,
): DieSheetLayout => {
  const turned = sheet.turned === true;
  const pieceW = num(turned ? piece.l : piece.w);
  const pieceL = num(turned ? piece.w : piece.l);
  const span = (n: number, p: number) => (p > 0 ? n * p + (n - 1) * num(gutter) : 0);
  const finishedW = r4(sheet.finishedW ?? span(sheet.across, pieceW));
  const finishedL = r4(sheet.finishedL ?? span(sheet.along, pieceL));
  return {
    out: numberOutOf(sheet),
    across: sheet.across,
    along: sheet.along,
    turned,
    pieceW,
    pieceL,
    finishedW,
    finishedL,
    typed: sheet.finishedW !== null || sheet.finishedL !== null,
    trimW: sheet.trimW,
    trimL: sheet.trimL,
    sheetW: finishedW > 0 ? r4(finishedW + sheet.trimW) : 0,
    sheetL: finishedL > 0 ? r4(finishedL + sheet.trimL) : 0,
  };
};

/** What the die leaves is the trim (never below none). */
export const dieOnSheet = (
  lay: DieSheetLayout,
  sheetW: number,
  sheetL: number,
): DieSheetLayout => ({
  ...lay,
  sheetW,
  sheetL,
  trimW: Math.max(0, r4(sheetW - lay.finishedW)),
  trimL: Math.max(0, r4(sheetL - lay.finishedL)),
});

/** With the trim asked for. */
export const dieFits = (lay: DieSheetLayout, sheetW: number, sheetL: number): boolean =>
  lay.sheetW <= sheetW + 1e-6 && lay.sheetL <= sheetL + 1e-6;

/** Whatever trim it leaves. */
export const dieGoesOn = (lay: DieSheetLayout, sheetW: number, sheetL: number): boolean =>
  lay.finishedW <= sheetW + SHEET_SLACK_IN && lay.finishedL <= sheetL + SHEET_SLACK_IN;

/** The same trim, with the most pieces that sheet gives; null when none fit. */
export const mostOutOnSheet = (
  sheet: DieSheet,
  piece: { readonly w: number; readonly l: number },
  sheetW: number,
  sheetL: number,
  gutter = 0,
): DieSheet | null => {
  const g = num(gutter);
  if (!(piece.w > 0 && piece.l > 0)) return null;
  const fit = (span: number, p: number) => Math.max(0, Math.floor((span + g) / (p + g) + 1e-9));
  const lay = (turned: boolean) => ({
    turned,
    across: fit(sheetW - sheet.trimW, turned ? piece.l : piece.w),
    along: fit(sheetL - sheet.trimL, turned ? piece.w : piece.l),
  });
  const a = lay(false);
  const b = lay(true);
  const best = b.across * b.along > a.across * a.along ? b : a;
  if (best.across * best.along < 1) return null;
  const { turned: _, ...rest } = sheet;
  return {
    ...rest,
    across: outOf(best.across),
    along: outOf(best.along),
    ...(best.turned ? { turned: true as const } : {}),
    finishedW: null,
    finishedL: null,
  };
};

/** Laid out as near square as the pieces allow. */
export const withNumberOut = (
  sheet: DieSheet,
  out: number,
  piece: { readonly w: number; readonly l: number },
): DieSheet => {
  const n = outOf(out);
  if (n === numberOutOf(sheet)) return sheet;
  const turned = sheet.turned === true;
  const w = turned ? piece.l : piece.w;
  const l = turned ? piece.w : piece.l;
  let best = { across: 1, along: n, off: Number.POSITIVE_INFINITY };
  for (let across = 1; across <= n; across++) {
    if (n % across !== 0) continue;
    const along = n / across;
    const off = Math.abs(across * w - along * l);
    if (off < best.off - 1e-9) best = { across, along, off };
  }
  return { ...sheet, across: best.across, along: best.along, finishedW: null, finishedL: null };
};

/** The trim takes up the difference; null = too small. */
export const withSheetSize = (
  sheet: DieSheet,
  piece: { readonly w: number; readonly l: number },
  size: { readonly sheetW?: number; readonly sheetL?: number },
  gutter = 0,
): DieSheet | null => {
  const lay = dieSheetLayout(sheet, piece, gutter);
  const trimW = size.sheetW === undefined ? sheet.trimW : r4(size.sheetW - lay.finishedW);
  const trimL = size.sheetL === undefined ? sheet.trimL : r4(size.sheetL - lay.finishedL);
  return trimW < 0 || trimL < 0 ? null : { ...sheet, trimW, trimL };
};

/** `1"`, or `1" × 0.5"` when the two ways differ. */
export const trimText = (lay: Pick<DieSheetLayout, "trimW" | "trimL">): string =>
  lay.trimW === lay.trimL
    ? `${inchesText(lay.trimW)}"`
    : `${inchesText(lay.trimW)}" × ${inchesText(lay.trimL)}"`;

/** "4 out (2 × 2)"; "1 out". */
export const outText = (lay: Pick<DieSheetLayout, "out" | "across" | "along">): string =>
  lay.out === 1 ? "1 out" : `${lay.out} out (${lay.across} × ${lay.along})`;

export const dieSheetSummary = (
  lay: DieSheetLayout,
): ReadonlyArray<{ readonly label: string; readonly value: string }> => [
  {
    label: "Finished size (die)",
    value: `${dimsText(lay.finishedW, lay.finishedL)} in · ${outText(lay)}`,
  },
  {
    label: "Sheet size",
    value: `${dimsText(lay.sheetW, lay.sheetL)} in · finished size + ${trimText(lay)} trim`,
  },
];

export const dieSheetNote = (lay: DieSheetLayout): string =>
  `Finished size (die) ${dimsText(lay.finishedW, lay.finishedL)} in, ${outText(lay)} · sheet size ${dimsText(lay.sheetW, lay.sheetL)} in (${trimText(lay)} trim)`;

export const specDieSize = (lay: DieSheetLayout) =>
  lay.finishedW > 0 && lay.finishedL > 0
    ? {
        dieSize: {
          widthIn: lay.finishedW,
          lengthIn: lay.finishedL,
          trimWidthIn: lay.trimW,
          trimLengthIn: lay.trimL,
        },
      }
    : {};
