/**
 * Inches and millimetres for printed documents. RL One stores sizes in sixteenths of an inch;
 * the floor reads decimal inches, and the Jumbo works in millimetres, so a box's printed
 * sizes (its dimensions, blank and scores) show both (1 in = 25.4 mm, rounded to 1 mm).
 * Board sheets are bought and stocked in inches and show inches only.
 */

import { inchesText, partNoSize } from "@rl-one/domain";
import { formatNumber } from "@/lib/format";

/**
 * Sixteenths as decimal inches, to 4 places with trailing zeros dropped, no unit mark: 244 → "15.25", 293 → "18.3125", 192 → "12". A sixteenth is exactly 0.0625″.
 */
export const inchText = (sixteenths: number) => inchesText(sixteenths / 16);

/** Sixteenths of an inch to whole millimetres: 244 → 387. */
export const toMm = (sixteenths: number) => Math.round((sixteenths / 16) * 25.4);

/** "15.25″ (387 mm)". */
export const inchMm = (sixteenths: number) => `${inchText(sixteenths)}″ (${toMm(sixteenths)} mm)`;

/** "15.25″ × 62.75″" and its metric line "387 × 1594 mm", dropping zero sizes. */
export const sizeInches = (sizes: ReadonlyArray<number>) =>
  sizes
    .filter((s) => s > 0)
    .map((s) => `${inchText(s)}″`)
    .join(" × ");
export const sizeMm = (sizes: ReadonlyArray<number>) => {
  const kept = sizes.filter((s) => s > 0);
  return kept.length === 0 ? "" : `${kept.map(toMm).join(" × ")} mm`;
};

/** Score parts: "2.125 – 14.0625 – 2.125″" and "54 – 357 – 54 mm". */
export const scoresInches = (parts: ReadonlyArray<number>) =>
  parts.length === 0 ? "" : `${parts.map(inchText).join(" – ")}″`;
export const scoresMm = (parts: ReadonlyArray<number>) =>
  parts.length === 0 ? "" : `${parts.map(toMm).join(" – ")} mm`;

export interface BoardSheet {
  readonly grade: string;
  readonly deckle16ths: number;
  readonly chop16ths: number;
}

/**
 * A board part number's grade and sheet size, width × length. RL One numbers new board
 * parts in inches after the grade ("ECT 32 C-48x96", "ECT 32 C-39.25x78.5"); older ones,
 * and those imported from OrderlineBOX, carry the size in zero-padded sixteenths
 * ("ECT 32 C-0244x1004" is 15.25 × 62.75). Anything else (a finished part, a sundry) is
 * null.
 */
export const parseBoardPartNo = (partNo: string | null | undefined): BoardSheet | null => {
  const m = /^(.*\S)\s*-\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)$/i.exec(partNo ?? "");
  if (!m?.[2] || !m[3]) return null;
  const deckle16ths = partNoSize(m[2]);
  const chop16ths = partNoSize(m[3]);
  if (deckle16ths <= 0 || chop16ths <= 0) return null;
  return { grade: m[1] ?? "", deckle16ths, chop16ths };
};

/** A board sheet, width × length in inches: "48 × 80 in", "39.25 × 78.5 in". */
export const sheetSizeText = (width16ths: number, length16ths: number) =>
  `${inchText(width16ths)} × ${inchText(length16ths)} in`;

/** A board part's sheet size from its part number ("48 × 80 in"), else null. */
export const boardSizeOf = (partNo: string | null | undefined) => {
  const board = parseBoardPartNo(partNo);
  return board ? sheetSizeText(board.deckle16ths, board.chop16ths) : null;
};

/** A part to name, with what its stock record says of its board when the caller has it. */
export interface NamedPart {
  readonly partNo: string;
  readonly grade?: string | null | undefined;
  readonly deckle16ths?: number | null | undefined;
  readonly chop16ths?: number | null | undefined;
  readonly isTrim?: boolean | undefined;
}

/**
 * A board part's grade and sheet size, from its stock record, else from its part number; null
 * for a part that is not board. Trim keeps the "TRIM" its part number starts with.
 */
export const boardSheetOf = (part: NamedPart): BoardSheet | null => {
  const parsed = parseBoardPartNo(part.partNo);
  const deckle16ths = part.deckle16ths || parsed?.deckle16ths;
  const chop16ths = part.chop16ths || parsed?.chop16ths;
  if (!deckle16ths || !chop16ths) return null;
  const grade = part.grade?.trim();
  const trim = part.isTrim === true || /^TRIM\s/i.test(part.partNo);
  return {
    grade: grade ? `${trim ? "TRIM " : ""}${grade}` : (parsed?.grade ?? part.partNo),
    deckle16ths,
    chop16ths,
  };
};

/**
 * "ECT 32 C · 15.25 × 62.75 in" for a board part, else the part number: how board reads on
 * board POs and wherever staff choose it.
 */
export const describePart = (part: NamedPart) => {
  const board = boardSheetOf(part);
  if (!board) return part.partNo;
  return `${board.grade} · ${sheetSizeText(board.deckle16ths, board.chop16ths)}`;
};

/** The same for a board lot or a move to trim, which name the size width and length. */
export const describeSheets = (row: {
  readonly partNo: string;
  readonly grade: string | null;
  readonly width16ths: number | null;
  readonly length16ths: number | null;
}) =>
  describePart({
    partNo: row.partNo,
    grade: row.grade,
    deckle16ths: row.width16ths,
    chop16ths: row.length16ths,
  });

/** The same from the part number alone. */
export const describePartNo = (partNo: string) => describePart({ partNo });

const pricedPer: Partial<Record<string, string>> = { EAC: "each", THO: "per thousand" };

/** What a price is for, in words, for the units common enough to have them: "each", else "BDL". */
export const unitWord = (unitCode: string): string => pricedPer[unitCode] ?? unitCode;

/** A quantity in its unit: "5,000" for pieces, "5 BDL" for anything else. */
export const unitQuantity = (quantity: number, unitCode: string): string =>
  unitCode === "EAC" ? formatNumber(quantity) : `${formatNumber(quantity)} ${unitCode}`;

/** A unit code after a price and a slash: "$0.50 / each", not "/ EAC". */
export const perWord = (code: string) => (code === "EAC" ? "each" : code);

/** A unit code as said after a quantity: "10 pcs", not "10 EAC". */
export const countWord = (code: string) => (code === "EAC" ? "pcs" : code);
