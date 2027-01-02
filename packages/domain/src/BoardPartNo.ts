import { inchesText, partNoSize } from "./Inches.ts";

export interface BoardSheetName {
  readonly grade: string;
  readonly deckle16ths: number;
  readonly chop16ths: number;
}

/**
 * Width × length. New board parts are in inches after the grade ("ECT 32 C-39.25x78.5"); older
 * ones, and those imported from OrderlineBOX, in zero-padded sixteenths ("ECT 32 C-0244x1004" is
 * 15.25 × 62.75). Anything else (a finished part, a sundry) is null.
 */
export const parseBoardPartNo = (partNo: string | null | undefined): BoardSheetName | null => {
  const m = /^(.*\S)\s*-\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)$/i.exec(partNo ?? "");
  if (!m?.[2] || !m[3]) return null;
  const deckle16ths = partNoSize(m[2]);
  const chop16ths = partNoSize(m[3]);
  if (deckle16ths <= 0 || chop16ths <= 0) return null;
  return { grade: m[1] ?? "", deckle16ths, chop16ths };
};

/** "39.25 × 78.5 in". */
export const sheetSizeText = (width16ths: number, length16ths: number) =>
  `${inchesText(width16ths / 16)} × ${inchesText(length16ths / 16)} in`;

/**
 * "ECT 32 C · 15.25 × 62.75 in"; any other part number as it is. For messages, where only the
 * number is at hand.
 */
export const describePartNo = (partNo: string): string => {
  const board = parseBoardPartNo(partNo);
  return board ? `${board.grade} · ${sheetSizeText(board.deckle16ths, board.chop16ths)}` : partNo;
};
