/**
 * Inches and millimetres for printed documents. RL One stores sizes in sixteenths of an inch;
 * the floor reads decimal inches, and the Jumbo works in millimetres, so a box's printed
 * sizes (its dimensions, blank and scores) show both (1 in = 25.4 mm, rounded to 1 mm).
 * Board sheets are bought and stocked in inches and show inches only.
 */

/**
 * Sixteenths as decimal inches, rounded to 4 places with trailing zeros dropped, no unit
 * mark: 244 → "15.25", 293 → "18.3125", 192 → "12". A sixteenth is exactly 0.0625″.
 */
export const inchText = (sixteenths: number) => String(Number((sixteenths / 16).toFixed(4)));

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

/** One size in a board part number: four or more digits are sixteenths, else inches. */
const partNoSize = (s: string) => (/^\d{4,}$/.test(s) ? Number(s) : Math.round(Number(s) * 16));

/**
 * A board part number's grade and sheet size, width × length. RL One numbers new board
 * parts in inches after the grade ("ECT 32 C-48x96", "ECT 32 C-39.25x78.5"); older ones,
 * and those imported from OrderlineBOX, carry the size in zero-padded sixteenths
 * ("ECT 32 C-0244x1004" is 15 1/4 × 62 3/4). Anything else (a finished part, a sundry) is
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

/** Sixteenths as inches and a reduced fraction, no inch mark: 628 → "39 1/4". */
const fractionText = (sixteenths: number) => {
  const whole = Math.floor(sixteenths / 16);
  let num = sixteenths % 16;
  let den = 16;
  while (num > 0 && num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  if (num === 0) return String(whole);
  return whole === 0 ? `${num}/${den}` : `${whole} ${num}/${den}`;
};

/** A board sheet, width × length in inches: "48 × 80 in", "39 1/4 × 78 1/2 in". */
export const sheetSizeText = (width16ths: number, length16ths: number) =>
  `${fractionText(width16ths)} × ${fractionText(length16ths)} in`;

/** A board part's sheet size from its part number ("48 × 80 in"), else null. */
export const boardSizeOf = (partNo: string | null | undefined) => {
  const board = parseBoardPartNo(partNo);
  return board ? sheetSizeText(board.deckle16ths, board.chop16ths) : null;
};

/** "ECT 32 C · 15 1/4 × 62 3/4 in" for a board part, else the part number. */
export const describePartNo = (partNo: string) => {
  const board = parseBoardPartNo(partNo);
  if (!board) return partNo;
  return `${board.grade} · ${sheetSizeText(board.deckle16ths, board.chop16ths)}`;
};
