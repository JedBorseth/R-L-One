/**
 * Inches and millimetres for printed documents. RL One stores sizes in sixteenths of an inch;
 * the floor reads decimal inches, and the Jumbo works in millimetres, so a box's printed
 * sizes (its dimensions, blank and scores) show both (1 in = 25.4 mm, rounded to 1 mm).
 * Board sheets are bought and stocked in inches and show inches only.
 */

import {
  describePartNo,
  inchesText,
  parseBoardPartNo,
  sameUnit,
  sheetSizeText,
} from "@rl-one/domain";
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

/** The same grade and sheet, however the size is spaced or written ("48 x 80", "0768x1280"). */
const sameBoard = (text: string, partNo: string) => {
  const [a, b] = [parseBoardPartNo(text.trim()), parseBoardPartNo(partNo)];
  const grade = (board: BoardSheet) => board.grade.replace(/\s+/g, " ").toUpperCase();
  return (
    a !== null &&
    b !== null &&
    grade(a) === grade(b) &&
    a.deckle16ths === b.deckle16ths &&
    a.chop16ths === b.chop16ths
  );
};

/** A purchase line that says no more of its board than the part number does. */
const namedByPartNo = (line: {
  readonly partNo: string | null;
  readonly description: string;
}): line is { readonly partNo: string; readonly description: string } =>
  line.partNo !== null &&
  parseBoardPartNo(line.partNo) !== null &&
  (line.description.trim() === "" || sameBoard(line.description, line.partNo));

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

/** Units whose price covers several pieces, or all of them: the quantity beside one is in pieces. */
const PRICED_BY_THE_COUNT: ReadonlySet<string> = new Set(["HUN", "THO", "TH", "TTH", "HTH", "LOT"]);
export const pricedByTheCount = (unitCode: string) => PRICED_BY_THE_COUNT.has(unitCode);

/**
 * What a purchase line is counted in: sheets for board, and for a supplier's step done before the
 * job is cut, whatever the unit code; "pcs" for pieces, however many a price covers; else its unit.
 */
export const purchaseUnit = (line: {
  readonly unitCode: string;
  readonly priceBasis: string;
  readonly inSheets?: boolean;
}) =>
  line.priceBasis === "per_msf" || line.inSheets === true
    ? "sheets"
    : countWord(pricedByTheCount(line.unitCode) ? "EAC" : line.unitCode);

/** What goods sent back to a supplier are counted in: board, known by its part number, in sheets. */
export const returnUnit = (ret: { readonly unitCode: string; readonly partNo: string | null }) =>
  parseBoardPartNo(ret.partNo) === null ? countWord(ret.unitCode) : "sheets";

/** What a delivery is counted in: sheets of board whatever their unit code, else "pcs". */
export const deliveryUnit = (
  line: { readonly unitCode: string; readonly kind: string },
  n?: number,
) => (line.kind === "sheets" ? "sheets" : countWord(line.unitCode, n));

const pricedPer: Partial<Record<string, string>> = { EAC: "each", THO: "per thousand" };

/** What a price is for, in words, for the units common enough to have them: "each", else "BDL". */
export const unitWord = (unitCode: string): string => pricedPer[sameUnit(unitCode)] ?? unitCode;

const pricedPerText: Partial<Record<string, string>> = {
  EAC: "each",
  THO: "per thousand",
  LOT: "for the lot",
  TON: "per ton",
  LB: "per lb",
};

/** What a price is for, said after the price: "each", "per MSF", "for the lot". */
export const pricedPerWords = (unitCode: string): string =>
  pricedPerText[sameUnit(unitCode)] ?? `per ${unitCode}`;

/** A quantity in its unit: "5,000" for pieces, "5 BDL" for anything else. */
export const unitQuantity = (quantity: number, unitCode: string): string =>
  sameUnit(unitCode) === "EAC" ? formatNumber(quantity) : `${formatNumber(quantity)} ${unitCode}`;

/** A unit code after a price and a slash: "$0.50 / each", not "/ EAC". */
export const perWord = (code: string) => (sameUnit(code) === "EAC" ? "each" : code);

/** A unit code as said after a quantity: "10 pcs", "1 pc", "1,200 lb", else the code. */
export const countWord = (code: string, n = 2) => {
  const unit = sameUnit(code);
  return unit === "EAC" ? (n === 1 ? "pc" : "pcs") : unit === "LB" ? "lb" : code;
};
