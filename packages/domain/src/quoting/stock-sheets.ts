import type { BoardSpec, Wall } from "../Quote.ts";
import {
  type BoardLiner,
  gradeLabel,
  HEX_FLUTE,
  hexGradeKey,
  hexThickness,
  isHexBoard,
} from "./board.ts";
import { num } from "./common.ts";
import { BOX_STYLES, blankInUse } from "./types/boxes/geometry.ts";
import { applyStyle, type BoxesInputs } from "./types/boxes/inputs.ts";
import type { BoxesRates } from "./types/boxes/rates.ts";
import type { CustomBoardLine } from "./types/custom.ts";
import type { PartitionRates } from "./types/partition/rates.ts";
import { type PartitionInputs, partitionGeometry } from "./types/partition.ts";

/**
 * Stock sheets on quotes (rl-erp CONTRACT-10 round 21, `ERP.qt.stockSheets`): the full stock
 * sheets on hand for a quote's board, with each sheet's number up per piece and its trim, best
 * fit first, and what "Use" writes into a quote's inputs. Pure: the server's `listStockSheets`
 * finds the sheets, the editor runs this on every edit.
 *
 * Matching (docs/quoting.md, "Stock sheets"): an RL One board grade is free text
 * ("ECT 32 C", "ECT32 B White", "200# BC"), so it is read into grade, flute, wall and liner by
 * `parseStockGrade` and compared with the quote's `BoardSpec`. Hex (honeycomb) grades name a
 * thickness instead ("HEX 1.0 Kraft"). A grade with any word this does not know (WRA, wax, a
 * customer's name) is special board and never matches.
 */

// ---------------------------------------------------------------------------------------
// Board matching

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

/** Upgrades and extras aren't stocked: the card says stock sheets are plain board. */
export const boardHasUpgrades = (board: BoardSpec): boolean =>
  Object.values(board.upgrades).some((v) => v !== false && v !== "") ||
  (board.extras?.length ?? 0) > 0;

/** "32 ECT C flute kraft", "48 ECT DW BC flute white" (rl-erp's card heading); '1" hex kraft'. */
export const stockBoardText = (board: StockBoardQuery): string =>
  [
    gradeLabel(board.grade),
    board.wall === "DW" ? "DW" : "",
    board.flute && !isHexBoard(board) ? `${board.flute} flute` : "",
    board.liner,
  ]
    .filter(Boolean)
    .join(" ");

// ---------------------------------------------------------------------------------------
// Number up and trim

/** A piece cut from the sheet; `n` pieces per unit (weights the trim; default 1). */
export interface StockSheetPiece {
  readonly label?: string;
  /** Across the sheet width (inches). */
  readonly w: number;
  readonly l: number;
  readonly n?: number;
}

export interface StockSheetPieceFit {
  readonly label: string;
  readonly up: number;
  /** % of the sheet not used by this piece's layout; 100 when it does not fit. */
  readonly trimPct: number;
  readonly n: number;
}

export interface StockSheetFit {
  readonly per: ReadonlyArray<StockSheetPieceFit>;
  /** Every piece fits at least once. */
  readonly fits: boolean;
  /** Trim weighted by pieces per unit; 100 unless it fits. */
  readonly trimPct: number;
  /** The number up when there is one piece. */
  readonly up: number | null;
}

/**
 * How many of each piece a W × L sheet gives and the trim. Without `rotate` the piece keeps its
 * direction (w across the sheet width: slotted blanks); with it the better way round wins
 * (pads, die cut, partitions).
 */
export const stockSheetFit = (
  sheetW: number,
  sheetL: number,
  pieces: ReadonlyArray<StockSheetPiece>,
  rotate: boolean,
): StockSheetFit => {
  const W = num(sheetW);
  const L = num(sheetL);
  const area = W * L;
  const fit = (w: number, l: number) => {
    const a = Math.floor(W / w + 1e-9) * Math.floor(L / l + 1e-9);
    return rotate ? Math.max(a, Math.floor(W / l + 1e-9) * Math.floor(L / w + 1e-9)) : a;
  };
  const per = pieces
    .filter((p) => num(p.w) > 0 && num(p.l) > 0)
    .map((p) => {
      const w = num(p.w);
      const l = num(p.l);
      const up = area > 0 ? fit(w, l) : 0;
      return {
        label: p.label ?? "",
        up,
        trimPct: up > 0 ? Math.max(0, (1 - (up * w * l) / area) * 100) : 100,
        n: num(p.n ?? 1) || 1,
      };
    });
  const fits = per.length > 0 && per.every((x) => x.up > 0);
  const weight = per.reduce((a, x) => a + x.n, 0) || 1;
  return {
    per,
    fits,
    trimPct: fits ? per.reduce((a, x) => a + x.trimPct * x.n, 0) / weight : 100,
    up: per.length === 1 ? (per[0]?.up ?? null) : null,
  };
};

/** A stock sheet the ranking needs: its size and how many are on hand. */
export interface StockSheetSize {
  readonly sheetW: number;
  readonly sheetL: number;
  readonly onHand: number;
}

/** Each sheet with its fit: sheets that fit first, then least trim, then most on hand. */
export const rankStockSheets = <S extends StockSheetSize>(
  sheets: ReadonlyArray<S>,
  pieces: ReadonlyArray<StockSheetPiece>,
  rotate: boolean,
): ReadonlyArray<S & { readonly fit: StockSheetFit }> =>
  sheets
    .map((s) => ({ ...s, fit: stockSheetFit(s.sheetW, s.sheetL, pieces, rotate) }))
    .sort(
      (a, b) =>
        Number(b.fit.fits) - Number(a.fit.fits) ||
        a.fit.trimPct - b.fit.trimPct ||
        b.onHand - a.onHand,
    );

// ---------------------------------------------------------------------------------------
// Hex board (docs/quoting.md, "Hex board")

/** The stock sheet "Use" was pressed on: its size and, to price hex, what it cost. */
export interface ChosenStockSheet {
  readonly sheetW: number;
  readonly sheetL: number;
  readonly partNo?: string;
  readonly unitCost?: number | null;
}

/** One hex board on the board list: a thickness and liner. */
export interface HexGrade {
  readonly grade: string;
  readonly liner: BoardLiner;
  /** Inches. */
  readonly thickness: number;
}

/** The hex boards among the board list's grades, thinnest first, each once. */
export const hexGradesOf = (
  materials: ReadonlyArray<{ readonly grade: string; readonly fluteCode: string | null }>,
): ReadonlyArray<HexGrade> => {
  const out = new Map<string, HexGrade>();
  for (const m of materials) {
    const g = parseStockGrade(m.grade, m.fluteCode);
    const thickness = g ? hexThickness(g.grade) : null;
    if (g && thickness !== null) {
      out.set(`${g.grade}|${g.liner}`, { grade: g.grade, liner: g.liner, thickness });
    }
  }
  return [...out.values()].sort(
    (a, b) => a.thickness - b.thickness || a.liner.localeCompare(b.liner),
  );
};

/**
 * A quote's board cut from `sheet`. No price book lists hex, so hex takes what that sheet cost,
 * per MSF of the sheet, and keeps it: a later change in the stock's cost does not move the
 * quote. A sheet with no cost on file leaves hex unpriced, for a typed $/MSF. Other board
 * stays priced from the books.
 */
export const boardFromStockSheet = (board: BoardSpec, sheet: ChosenStockSheet): BoardSpec => {
  if (!isHexBoard(board)) return board;
  const { custom: _was, ...plain } = board;
  const sqft = (num(sheet.sheetW) * num(sheet.sheetL)) / 144;
  const cost = num(sheet.unitCost);
  if (!(sqft > 0 && cost > 0)) return plain;
  return {
    ...plain,
    custom: {
      perMSF: Math.round((cost / sqft) * 1000 * 10000) / 10000,
      supplierName: "",
      ...(sheet.partNo ? { stockPartNo: sheet.partNo } : {}),
    },
  };
};

// ---------------------------------------------------------------------------------------
// The quote types

/** Box quotes: the blank; pads and die cut may turn, other boxes keep their direction. */
export const boxStockPieces = (
  inputs: BoxesInputs,
  R: BoxesRates,
): { readonly pieces: ReadonlyArray<StockSheetPiece>; readonly rotate: boolean } => {
  const st = BOX_STYLES[inputs.style];
  const b = blankInUse(applyStyle(inputs, R), R);
  return { pieces: [{ w: b.w, l: b.l }], rotate: st.padSheet || st.dieCut };
};

/**
 * "Use" on a box quote: pads and die cut cut from that stock sheet (stock layout); other boxes
 * order that sheet at its number up. null when the blank does not fit. Hex takes the sheet's
 * cost (`boardFromStockSheet`).
 */
export const stockSheetOnBox = (
  inputs: BoxesInputs,
  sheet: ChosenStockSheet,
  R: BoxesRates,
): BoxesInputs | null => {
  const st = BOX_STYLES[inputs.style];
  const board = boardFromStockSheet(inputs.board, sheet);
  if (st.padSheet) {
    return {
      ...inputs,
      board,
      padSheet: { mode: "stock", stockW: sheet.sheetW, stockL: sheet.sheetL },
    };
  }
  const b = blankInUse(applyStyle(inputs, R), R);
  if (!(b.w > 0 && b.l > 0)) return null;
  const up = Math.floor(sheet.sheetW / b.w + 1e-9) * Math.floor(sheet.sheetL / b.l + 1e-9);
  if (!(up > 0)) return null;
  const first = inputs.orderSheets[0] ?? {
    auto: true,
    sheetW: 0,
    sheetL: 0,
    up: 1,
    oversPct: null,
  };
  return {
    ...inputs,
    board,
    orderSheets: [
      { ...first, auto: false, sheetW: sheet.sheetW, sheetL: sheet.sheetL, up },
      ...inputs.orderSheets.slice(1),
    ],
  };
};

/** "Use" on a custom quote's board line: that sheet, at the blank's number up when it has one. */
export const stockSheetOnLine = (
  line: CustomBoardLine,
  sheet: ChosenStockSheet,
  blank: { readonly w: number; readonly l: number } | null,
): CustomBoardLine => {
  const up = blank ? stockSheetFit(sheet.sheetW, sheet.sheetL, [blank], true).up : null;
  return {
    ...line,
    sheetW: sheet.sheetW,
    sheetL: sheet.sheetL,
    ...(up !== null && up > 0 ? { outs: up } : {}),
    board: line.board && boardFromStockSheet(line.board, sheet),
  };
};

const PARTITION_PIECE_LABELS = { long: "Long", short: "Short", pad: "Pads" } as const;

/** Corrugated partitions: the long and short pieces (or the pad), weighted by pieces per partition. */
export const partitionStockPieces = (
  inputs: PartitionInputs,
  R: PartitionRates,
): ReadonlyArray<StockSheetPiece> =>
  partitionGeometry(inputs, R)
    .parts.filter((p) => p.ppu > 0)
    .map((p) => ({ label: PARTITION_PIECE_LABELS[p.key], w: p.w, l: p.l, n: p.ppu }));

/** "Use" on a partition quote: lay the pieces out on that stock sheet. */
export const stockSheetOnPartition = (
  inputs: PartitionInputs,
  sheet: { readonly sheetW: number; readonly sheetL: number },
): PartitionInputs => ({
  ...inputs,
  sheet: { ...inputs.sheet, mode: "stock", stockW: sheet.sheetW, stockL: sheet.sheetL },
});
