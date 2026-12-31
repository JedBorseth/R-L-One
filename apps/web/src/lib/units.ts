/**
 * Inches and millimetres for printed documents. RL One stores sizes in sixteenths of an inch;
 * the floor reads decimal inches, and the Jumbo works in millimetres, so a box's printed
 * sizes (its dimensions, blank and scores) show both (1 in = 25.4 mm, rounded to 1 mm).
 * Board sheets are bought and stocked in inches and show inches only.
 */

<<<<<<< HEAD
import {
  describePartNo,
  fractionsToDecimals,
  inchesText,
  parseBoardPartNo,
  partNoSize,
  sheetSizeText,
} from "@rl-one/domain";
=======
import { inchesText, partNoSize } from "@rl-one/domain";
>>>>>>> refs/pr/617
import { formatNumber } from "@/lib/format";

export { describePartNo, parseBoardPartNo, sheetSizeText };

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

<<<<<<< HEAD
=======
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

>>>>>>> refs/pr/617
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

/** A purchase line that says no more of its board than the part number does. */
const namedByPartNo = (line: {
  readonly partNo: string | null;
  readonly description: string;
}): line is { readonly partNo: string; readonly description: string } =>
  line.partNo !== null &&
  parseBoardPartNo(line.partNo) !== null &&
  (line.description.trim() === "" || line.description.trim() === line.partNo);

/** What a purchase or receipt line is for: its description, or board by its grade and size. */
export const purchaseLineText = (line: {
  readonly partNo: string | null;
  readonly description: string;
}) =>
  namedByPartNo(line)
    ? describePartNo(line.partNo)
    : line.description || (line.partNo === null ? "" : describePartNo(line.partNo));

/** The same beside a column that has the sheet's size already: board by its grade alone. */
export const purchaseLineGrade = (line: {
  readonly partNo: string | null;
  readonly description: string;
}) => {
  const board = namedByPartNo(line) ? parseBoardPartNo(line.partNo) : null;
  return board ? board.grade : line.description;
};

/** What a purchase line is counted in: board in sheets, whatever its unit code, else "pcs". */
export const purchaseUnit = (line: { readonly unitCode: string; readonly priceBasis: string }) =>
  line.priceBasis === "per_msf" ? "sheets" : countWord(line.unitCode);

const pricedPer: Partial<Record<string, string>> = { EAC: "each", THO: "per thousand" };

/** What a price is for, in words, for the units common enough to have them: "each", else "BDL". */
export const unitWord = (unitCode: string): string => pricedPer[unitCode] ?? unitCode;

/** A quantity in its unit: "5,000" for pieces, "5 BDL" for anything else. */
export const unitQuantity = (quantity: number, unitCode: string): string =>
  unitCode === "EAC" ? formatNumber(quantity) : `${formatNumber(quantity)} ${unitCode}`;
<<<<<<< HEAD

/** A sheet size typed in a search, and what was typed around it. */
export interface SizeSearch {
  readonly width16ths: number;
  /** The length as far as it is typed, in inches; "" for none yet. */
  readonly length: string;
  /** The rest of the search: a grade, say. */
  readonly rest: string;
}

const TYPED_SIZE =
  /(?<![\d.])(\d+(?:\.\d+)?)\s*(?:"|″|in)?\s*[x×*]\s*(?:(\d+(?:\.\d*)?)\s*(?:"|″|in\b)?|$)/i;

/**
 * The sheet size in a search: "48 x 96", "48x96", "48 × 96", "48 1/2 x 96" or, still being
 * typed, "48 x". Four or more digits are sixteenths, as in a board part number. Null when no
 * size is typed.
 */
export const sizeSearch = (search: string): SizeSearch | null => {
  const typed = fractionsToDecimals(search);
  const m = TYPED_SIZE.exec(typed);
  if (!m?.[1]) return null;
  const length = m[2] ?? "";
  return {
    width16ths: partNoSize(m[1]),
    length: /^\d{4,}$/.test(length)
      ? inchText(Number(length))
      : length.includes(".")
        ? length.replace(/\.?0*$/, "")
        : length,
    rest: `${typed.slice(0, m.index)} ${typed.slice(m.index + m[0].length)}`.replace(
      /^[\s·,-]+|[\s·,-]+$/g,
      "",
    ),
  };
};

/** The sheet is the size searched for, width × length, or starts with what is typed of it. */
export const isSizeSearched = (
  size: SizeSearch,
  sheet: Pick<BoardSheet, "deckle16ths" | "chop16ths">,
) => sheet.deckle16ths === size.width16ths && inchText(sheet.chop16ths).startsWith(size.length);

/** A unit code after a price and a slash: "$0.50 / each", not "/ EAC". */
export const perWord = (code: string) => (code === "EAC" ? "each" : code);

/** A unit code as said after a quantity: "10 pcs", not "10 EAC". */
export const countWord = (code: string) => (code === "EAC" ? "pcs" : code);
=======
>>>>>>> refs/pr/617
