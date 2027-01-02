import type { BoardSpec } from "../Quote.ts";
import { type BoardLiner, gradeLabel, hexThickness, isHexBoard } from "./board.ts";
import { num } from "./common.ts";
import { parseStockGrade, type StockBoardQuery } from "./stock-grades.ts";
import { mostOutOnSheet } from "./types/boxes/die-sheet.ts";
import { BOX_STYLES, blankInUse, blanksUp } from "./types/boxes/geometry.ts";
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
 * `parseStockGrade` (stock-grades.ts) and compared with the quote's `BoardSpec`. Hex (honeycomb) grades name a
 * thickness instead ("HEX 1.0 Kraft"). A grade with any word this does not know (WRA, wax, a
 * customer's name) is special board and never matches.
 */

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
  /** Trim a die needs on the sheet, inches, both sides together, and the gap between pieces. */
  readonly trimW?: number;
  readonly trimL?: number;
  readonly gutter?: number;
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
  const fit = (w: number, l: number, p: StockSheetPiece) => {
    const g = num(p.gutter);
    const across = (size: number) =>
      Math.max(0, Math.floor((W - num(p.trimW) + g) / (size + g) + 1e-9));
    const along = (size: number) =>
      Math.max(0, Math.floor((L - num(p.trimL) + g) / (size + g) + 1e-9));
    const a = across(w) * along(l);
    return rotate ? Math.max(a, across(l) * along(w)) : a;
  };
  const per = pieces
    .filter((p) => num(p.w) > 0 && num(p.l) > 0)
    .map((p) => {
      const w = num(p.w);
      const l = num(p.l);
      const up = area > 0 ? fit(w, l, p) : 0;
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
  const die = st.dieCut ? inputs.dieSheet : undefined;
  return {
    pieces: [
      {
        w: b.w,
        l: b.l,
        ...(die ? { trimW: die.trimW, trimL: die.trimL, gutter: num(R.dcGutter) } : {}),
      },
    ],
    rotate: st.padSheet || st.dieCut,
  };
};

/**
 * "Use" on a box quote: pads and die cut cut from that stock sheet (stock layout), a die taking
 * the most pieces that leave its trim; other boxes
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
    const most =
      st.dieCut && inputs.dieSheet
        ? mostOutOnSheet(
            inputs.dieSheet,
            blankInUse(applyStyle(inputs, R), R),
            sheet.sheetW,
            sheet.sheetL,
            R.dcGutter,
          )
        : null;
    return {
      ...inputs,
      board,
      ...(most ? { dieSheet: most } : {}),
      padSheet: { mode: "stock", stockW: sheet.sheetW, stockL: sheet.sheetL },
    };
  }
  const b = blankInUse(applyStyle(inputs, R), R);
  const up = blanksUp(b, sheet.sheetW, sheet.sheetL);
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
      { ...first, auto: false, stock: true, sheetW: sheet.sheetW, sheetL: sheet.sheetL, up },
      ...inputs.orderSheets.slice(1),
    ],
  };
};

/**
 * "Use" on a custom quote's board line: that sheet, at the blank's number up when it has one.
 * `turns` when the blank may lie either way round (`customBlankTurns`).
 */
export const stockSheetOnLine = (
  line: CustomBoardLine,
  sheet: ChosenStockSheet,
  blank: { readonly w: number; readonly l: number } | null,
  turns: boolean,
): CustomBoardLine => {
  // A box no longer die cut may still have the layout of its die.
  const most =
    turns && line.dieSheet && blank
      ? mostOutOnSheet(line.dieSheet, blank, sheet.sheetW, sheet.sheetL)
      : null;
  const up = most
    ? most.across * most.along
    : blank
      ? stockSheetFit(sheet.sheetW, sheet.sheetL, [blank], turns).up
      : null;
  return {
    ...line,
    ...(most ? { dieSheet: most } : {}),
    stock: true,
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
