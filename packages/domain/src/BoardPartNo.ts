import { inchesText } from "./Inches.ts";

/** A board sheet by its grade and size, sixteenths of an inch. */
export interface BoardSheetName {
  readonly grade: string;
  readonly deckle16ths: number;
  readonly chop16ths: number;
}

/** One size in a board part number, in sixteenths: four or more digits are sixteenths, else inches. */
export const partNoSize = (s: string) =>
  /^\d{4,}$/.test(s) ? Number(s) : Math.round(Number(s) * 16);

/**
 * A board part number's grade and sheet size, width × length. RL One numbers new board
 * parts in inches after the grade ("ECT 32 C-48x96", "ECT 32 C-39.25x78.5"); older ones,
 * and those imported from OrderlineBOX, carry the size in zero-padded sixteenths
 * ("ECT 32 C-0244x1004" is 15.25 × 62.75). Anything else (a finished part, a sundry) is
 * null.
 */
export const parseBoardPartNo = (partNo: string | null | undefined): BoardSheetName | null => {
  const m = /^(.*\S)\s*-\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)$/i.exec(partNo ?? "");
  if (!m?.[2] || !m[3]) return null;
  const deckle16ths = partNoSize(m[2]);
  const chop16ths = partNoSize(m[3]);
  if (deckle16ths <= 0 || chop16ths <= 0) return null;
  return { grade: m[1] ?? "", deckle16ths, chop16ths };
};

/** A board sheet, width × length in inches: "48 × 80 in", "39.25 × 78.5 in". */
export const sheetSizeText = (width16ths: number, length16ths: number) =>
  `${inchesText(width16ths / 16)} × ${inchesText(length16ths / 16)} in`;

/**
 * A board part number as staff read it, "ECT 32 C · 15.25 × 62.75 in"; any other part number as
 * it is. For messages, where only the number is at hand.
 */
export const describePartNo = (partNo: string): string => {
  const board = parseBoardPartNo(partNo);
  return board ? `${board.grade} · ${sheetSizeText(board.deckle16ths, board.chop16ths)}` : partNo;
};
