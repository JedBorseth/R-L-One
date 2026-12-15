/**
 * Inches and millimetres for printed documents. RL One stores sizes in sixteenths of an inch;
 * the floor reads decimal inches, and the Jumbo works in millimetres, so every printed
 * dimension shows both (1 in = 25.4 mm, rounded to 1 mm).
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

/**
 * A board part number's grade and sheet size. RL One's board parts carry the size in
 * sixteenths after the grade: "ECT 32 C-0244x1004" is ECT 32 C, 15.25″ × 62.75″.
 * Anything else (a finished part, a sundry) is null.
 */
export const parseBoardPartNo = (partNo: string | null | undefined): BoardSheet | null => {
  const m = /^(.*\S)\s*-\s*(\d{3,5})x(\d{3,5})$/.exec(partNo ?? "");
  if (!m) return null;
  const deckle16ths = Number(m[2]);
  const chop16ths = Number(m[3]);
  if (deckle16ths <= 0 || chop16ths <= 0) return null;
  return { grade: m[1] ?? "", deckle16ths, chop16ths };
};

/** "ECT 32 C · 15.25″ × 62.75″ (387 × 1594 mm)" for a board part, else the part number. */
export const describePartNo = (partNo: string) => {
  const board = parseBoardPartNo(partNo);
  if (!board) return partNo;
  const sizes = [board.deckle16ths, board.chop16ths];
  return `${board.grade} · ${sizeInches(sizes)} (${sizeMm(sizes)})`;
};
