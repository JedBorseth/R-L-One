import type { BoardSpec, Wall } from "../Quote.ts";
import { type BoardLiner, HEX_FLUTE, hexGradeKey, hexThickness } from "./board.ts";

/**
 * Matching a quote's board to the board list, whose grades are free text ("ECT 32 C"), for stock
 * sheets (stock-sheets.ts) and the preferred suppliers (common.ts).
 */

/** A stock board grade read from its text: the quote's grade key, flute, wall and liner. */
export interface StockBoardGrade {
  /** The quote's grade key: "ECT32", "200#", "HEX1". */
  readonly grade: string;
  /** null when neither the grade text nor the material names a flute. */
  readonly flute: string | null;
  /** From the flute (two flutes = double wall); null without a flute. */
  readonly wall: Wall | null;
  readonly liner: BoardLiner;
}

/** Flute words in a grade's text. */
export const STOCK_FLUTES: ReadonlyArray<string> = [
  "A",
  "B",
  "C",
  "E",
  "F",
  "BC",
  "EB",
  "BE",
  "CC",
];

/**
 * Liner words in a grade's text ("ECT 32 B White", "ECT40 C KW", "ECT 23 E KRAFT"); no word
 * means kraft. Add a word here when a new spelling turns up.
 */
export const STOCK_LINER_WORDS: Readonly<Record<string, BoardLiner>> = {
  K: "kraft",
  KR: "kraft",
  KRAFT: "kraft",
  W: "white",
  WH: "white",
  WHT: "white",
  WHITE: "white",
  KW: "white",
  MW: "white",
  COATED: "coated",
  CTD: "coated",
};

/** The grade at the start of a grade's text → the quote's grade key and what is left. */
const GRADE_PATTERNS: ReadonlyArray<readonly [RegExp, (n: string) => string]> = [
  [/^ECT\s*(\d+)\b/, (n) => `ECT${n}`],
  [/^(\d+)\s*ECT\b/, (n) => `ECT${n}`],
  [/^(\d+)\s*(?:#|LBS?\b)/, (n) => `${n}#`],
  // Hex by its thickness in inches: "HEX 1.0", "HEX 0.625".
  [/^HEX\s*(\d*\.?\d+)"?(?=\s|$)/, (n) => hexGradeKey(Number(n))],
];

const readGrade = (text: string): { readonly grade: string; readonly rest: string } | null => {
  const s = text.trim().toUpperCase().replace(/\s+/g, " ");
  for (const [re, key] of GRADE_PATTERNS) {
    const m = s.match(re);
    if (m?.[1]) return { grade: key(m[1]), rest: s.slice(m[0].length).trim() };
  }
  return null;
};

/** A quote grade key in any spelling ("ECT 32", "32ECT", "200 #") → "ECT32", "200#"; else as typed, upper case. */
export const stockGradeKey = (grade: string): string => {
  const g = readGrade(grade);
  return g && g.rest === "" ? g.grade : grade.trim().toUpperCase().replace(/\s+/g, "");
};

/** Two flutes (BC, EB) make double wall; hex (HC) is one board. */
export const fluteWall = (flute: string): Wall =>
  flute.length >= 2 && flute !== HEX_FLUTE ? "DW" : "SW";

/**
 * Reads a board grade's text (and the material's flute code, which wins when set) into what a
 * quote's board is matched on; null when it is not plain corrugated board this can read.
 */
export const parseStockGrade = (
  text: string,
  materialFlute: string | null = null,
): StockBoardGrade | null => {
  const g = readGrade(text);
  if (!g) return null;
  const hex = g.grade.startsWith("HEX");
  if (hex && hexThickness(g.grade) === null) return null;
  let flute: string | null = hex ? HEX_FLUTE : null;
  let liner: BoardLiner | null = null;
  for (const word of g.rest === "" ? [] : g.rest.split(" ")) {
    if (STOCK_FLUTES.includes(word) && flute === null) {
      flute = word;
      continue;
    }
    const l = STOCK_LINER_WORDS[word];
    if (l !== undefined && (liner === null || liner === l)) {
      liner = l;
      continue;
    }
    return null;
  }
  const f = materialFlute && !hex ? materialFlute.trim().toUpperCase() : flute;
  return { grade: g.grade, flute: f, wall: f ? fluteWall(f) : null, liner: liner ?? "kraft" };
};

/**
 * Which liner a board grade's text names, for the docket: white or coated when any word says
 * so ("ECT 32 B White", "ECT40 C KW"), else kraft, as `parseStockGrade` reads a grade with no
 * liner word. Unlike `parseStockGrade` it reads special board too ("ECT 32 C White WRA").
 */
export const gradeLiner = (grade: string): BoardLiner => {
  let liner: BoardLiner = "kraft";
  for (const word of grade
    .trim()
    .toUpperCase()
    .split(/[^A-Z0-9#]+/)) {
    const l = STOCK_LINER_WORDS[word];
    if (l === "coated") return l;
    if (l === "white") liner = l;
  }
  return liner;
};

/** The parts of a quote's board a stock sheet is matched on. */
export type StockBoardQuery = Pick<BoardSpec, "wall" | "flute" | "grade" | "liner">;

/** Just what stock is matched on, so equal boards share one lookup. */
export const stockBoardQuery = (board: BoardSpec): StockBoardQuery => ({
  wall: board.wall,
  flute: board.flute,
  grade: board.grade,
  liner: board.liner,
});

/**
 * Same grade and liner, and the same flute (and so wall) when both name one, as rl-erp
 * (a stock grade without a flute matches on grade, wall unknown).
 */
export const stockBoardMatches = (board: StockBoardQuery, stock: StockBoardGrade): boolean => {
  if (stockGradeKey(board.grade) !== stock.grade) return false;
  if (board.liner !== stock.liner) return false;
  if (stock.wall !== null && stock.wall !== board.wall) return false;
  if (board.flute && stock.flute && board.flute.toUpperCase() !== stock.flute) return false;
  return true;
};
