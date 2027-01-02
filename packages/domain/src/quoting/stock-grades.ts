import type { BoardSpec, Wall } from "../Quote.ts";
import { type BoardLiner, HEX_FLUTE, hexGradeKey, hexThickness } from "./board.ts";

/** Matching a quote's board to the board list, whose grades are free text ("ECT 32 C"). */

interface StockBoardGrade {
  /** The quote's grade key: "ECT32", "200#", "HEX1". */
  readonly grade: string;
  /** null when neither the grade text nor the material names a flute. */
  readonly flute: string | null;
  /** Two flutes = double wall; null without a flute. */
  readonly wall: Wall | null;
  readonly liner: BoardLiner;
}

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

/** No word means kraft. Add a word here when a new spelling turns up. */
const STOCK_LINER_WORDS: Readonly<Record<string, BoardLiner>> = {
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

/** Any spelling ("ECT 32", "32ECT", "200 #") → "ECT32", "200#"; else as typed, upper case. */
export const stockGradeKey = (grade: string): string => {
  const g = readGrade(grade);
  return g && g.rest === "" ? g.grade : grade.trim().toUpperCase().replace(/\s+/g, "");
};

/** Two flutes (BC, EB) make double wall; hex (HC) is one board. */
export const fluteWall = (flute: string): Wall =>
  flute.length >= 2 && flute !== HEX_FLUTE ? "DW" : "SW";

/**
 * The material's flute code wins when set. null when it is not plain corrugated board: any word not
 * known here (WRA, wax, a customer's name) is special board and never matches.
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

/** For the docket. Unlike `parseStockGrade` it reads special board too ("ECT 32 C White WRA"). */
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

export type StockBoardQuery = Pick<BoardSpec, "wall" | "flute" | "grade" | "liner">;

/** Only these, so equal boards share one lookup. */
export const stockBoardQuery = (board: BoardSpec): StockBoardQuery => ({
  wall: board.wall,
  flute: board.flute,
  grade: board.grade,
  liner: board.liner,
});

/** A stock grade without a flute matches on grade, wall unknown. */
export const stockBoardMatches = (board: StockBoardQuery, stock: StockBoardGrade): boolean => {
  if (stockGradeKey(board.grade) !== stock.grade) return false;
  if (board.liner !== stock.liner) return false;
  if (stock.wall !== null && stock.wall !== board.wall) return false;
  if (board.flute && stock.flute && board.flute.toUpperCase() !== stock.flute) return false;
  return true;
};
