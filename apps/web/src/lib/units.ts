/**
 * Inches and millimetres for printed documents. RL One stores sizes in sixteenths of an inch;
 * the floor reads inches, and the Jumbo works in millimetres, so every printed dimension
 * shows both (1 in = 25.4 mm, rounded to 1 mm).
 */

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Sixteenths as inches with a reduced fraction and no unit mark: 244 → "15 1/4". */
export const inchText = (sixteenths: number) => {
  const whole = Math.floor(sixteenths / 16);
  const rest = sixteenths % 16;
  if (rest === 0) return String(whole);
  const d = gcd(rest, 16);
  const fraction = `${rest / d}/${16 / d}`;
  return whole === 0 ? fraction : `${whole} ${fraction}`;
};

/** Sixteenths of an inch to whole millimetres: 244 → 387. */
export const toMm = (sixteenths: number) => Math.round((sixteenths / 16) * 25.4);

/** "15 1/4″ (387 mm)". */
export const inchMm = (sixteenths: number) => `${inchText(sixteenths)}″ (${toMm(sixteenths)} mm)`;

/** "15 1/4″ × 62 3/4″" and its metric line "387 × 1594 mm", dropping zero sizes. */
export const sizeInches = (sizes: ReadonlyArray<number>) =>
  sizes
    .filter((s) => s > 0)
    .map((s) => `${inchText(s)}″`)
    .join(" × ");
export const sizeMm = (sizes: ReadonlyArray<number>) => {
  const kept = sizes.filter((s) => s > 0);
  return kept.length === 0 ? "" : `${kept.map(toMm).join(" × ")} mm`;
};

/** Score parts: "2 1/8 – 14 1/16 – 2 1/8″" (no break inside a part) and "54 – 357 – 54 mm". */
export const scoresInches = (parts: ReadonlyArray<number>) =>
  parts.length === 0 ? "" : `${parts.map((p) => inchText(p).replace(" ", "\u00a0")).join(" – ")}″`;
export const scoresMm = (parts: ReadonlyArray<number>) =>
  parts.length === 0 ? "" : `${parts.map(toMm).join(" – ")} mm`;

export interface BoardSheet {
  readonly grade: string;
  readonly deckle16ths: number;
  readonly chop16ths: number;
}

/**
 * A board part number's grade and sheet size. RL One's board parts carry the size in
 * sixteenths after the grade: "ECT 32 C-0244x1004" is ECT 32 C, 15 1/4″ × 62 3/4″.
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

/** "ECT 32 C · 15 1/4″ × 62 3/4″ (387 × 1594 mm)" for a board part, else the part number. */
export const describePartNo = (partNo: string) => {
  const board = parseBoardPartNo(partNo);
  if (!board) return partNo;
  const sizes = [board.deckle16ths, board.chop16ths];
  return `${board.grade} · ${sizeInches(sizes)} (${sizeMm(sizes)})`;
};
