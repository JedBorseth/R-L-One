import type { BoardSpec } from "../../Quote.ts";
import { type BoardResolution, customBoardPart, defaultBoardSpec } from "../board.ts";
import {
  benefitsTotal,
  clone,
  columnLabel,
  gpByColIfAny,
  intText,
  marginOf,
  normalizeColumns,
  num,
  numOr,
  r4,
  type SheetLine,
  sheetOrder,
} from "../common.ts";
import { oneTimeCharge } from "../one-time.ts";
import type {
  Alternative,
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  ColumnsInput,
  NearBreak,
  OneTimeCharge,
  OrderSheet,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  RollOrder,
  SpecDraft,
  SpecPieceDraft,
  SpecRouteDraft,
} from "../types.ts";
import { boxesRates } from "./boxes/rates.ts";
import {
  type PartitionPieceLayout,
  partitionRollLayout,
  partitionSheetLayout,
} from "./partition/layout.ts";
import {
  collapsedPartition,
  type PartitionPallet,
  partitionBundleQty,
  partitionPallet,
  partitionPalletText,
} from "./partition/pallet.ts";
import {
  defaultPartitionRates,
  PARTITION_CHIP_BRACKETS,
  PARTITION_CHIP_BREAKS,
  PARTITION_DEFAULT_CELL_INDEX,
  type PartitionCell,
  type PartitionMachine,
  type PartitionMachineKey,
  type PartitionRates,
  partitionChipBracketIdx,
  partitionRates,
} from "./partition/rates.ts";
import {
  type PartitionSetLayout,
  type PartitionSetPieces,
  partitionSetsCustom,
  partitionSetsOnRoll,
  partitionSetsOnSheet,
  partitionStripsText,
} from "./partition/sets.ts";

export * from "./partition/layout.ts";
export * from "./partition/pallet.ts";
export * from "./partition/rates.ts";
export * from "./partition/sets.ts";

/**
 * Partitions (rl-erp legacy/js/templates/partition.js, PARTITIONS COSTING in partition.xlsm,
 * rounds 17, 18 and 20 of rl-erp's docs/CONTRACT-10.md). Current (v2) behaviour only.
 *
 *   pieces           long pieces H × L and short pieces H × W from the cell count (a pad is one W × L piece)
 *   layout           whole partitions on one sheet (`sheet.layout` "sets", RL One, Trello card 54): every
 *                    piece of a partition from the same sheet, sets a sheet = number up (`partition/sets.ts`);
 *                    or each piece on its own sheet ("pieces", rl-erp, and quotes saved before card 54):
 *                    chipboard: across a roll width (least trim), sheet length = whole pieces ≤ maxSheetL;
 *                    corrugated: on a stock sheet, or a custom no-trim sheet; or sheets typed by hand ('manual')
 *   sq ft / partition = Σ pieces × sheet area ÷ number up × (1 + waste)   (sets: sheet area ÷ sets × (1 + waste);
 *                    manual: piece area × (1 + waste))
 *   material         = $/MSF × sq ft ÷ 1000 (chipboard row by total sq ft, or the price books)
 *   machines         $/pc = (wages × (1 + benefits) + machine $/hr) ÷ speed × (pieces | sheets | 1) per partition
 *   set-up           = Σ ticked machines' set-up ÷ partitions (slotter twice unless square with the same slots)
 *   selling          = cost ÷ (1 − GP); CAD selling = selling × (1 − discount); US$ = CAD ÷ usdSell
 */

export type PartitionSheetMode = "stock" | "custom" | "manual";

/**
 * "sets": whole partitions on one sheet (RL One, Trello card 54, new quotes); "pieces": each
 * piece on a sheet of its own (rl-erp; a quote saved before card 54 keeps it, and its prices).
 */
export type PartitionSheetLayout = "sets" | "pieces";

/** A sheet-to-order line as the estimator left it (rl-erp `inputs.orderSheets`). */
export interface PartitionOrderLine {
  readonly key: string;
  /** Size and number up follow the layout (or the piece) until the estimator types them. */
  readonly auto: boolean;
  readonly sheetW: number;
  readonly sheetL: number;
  readonly up: number;
  /** null = the settings' overs %. */
  readonly oversPct: number | null;
}

export interface PartitionInputs extends BaseInputs {
  readonly columns: ColumnsInput;
  /** A `cells[].name` from the rates, or "custom". */
  readonly cellType: string;
  readonly custom: { readonly long: number; readonly short: number; readonly manual: number };
  readonly metric: boolean;
  /** Box inside length / width and partition height, inches. */
  readonly L: number;
  readonly W: number;
  readonly H: number;
  /** The same in mm, used when `metric`. */
  readonly mmL: number;
  readonly mmW: number;
  readonly mmH: number;
  readonly material: "chip" | "board";
  readonly chipLabel: string;
  /** Chipboard $/MSF by bracket for this quote (seeded from the rates). */
  readonly chipPrices: ReadonlyArray<number>;
  readonly board: BoardSpec;
  /** Corrugated: your $/MSF instead of the price books (null = price book). */
  readonly msfOverride: number | null;
  readonly sheeter: boolean;
  readonly guillotine: boolean;
  readonly slotter: boolean;
  /** Corrugated only; chipboard is always die cut. */
  readonly diecut: boolean;
  readonly dcMachine: "rotary" | "flatbed";
  readonly strip: boolean;
  /** 1 easy, 2 medium, 3 hard. */
  readonly stripDiff: number;
  /** A new cutting die, one-time $ (0 = existing die). */
  readonly dieCost: number;
  /** The new die's cost is still to be confirmed. */
  readonly dieToConfirm?: true;
  /** Unticked = shipped knocked down. */
  readonly assembly: boolean;
  readonly sheet: {
    /** Chipboard: 'stock' (= off the roll) or 'manual'; corrugated: 'stock', 'custom' or 'manual'. */
    readonly mode: PartitionSheetMode;
    readonly stockW: number;
    readonly stockL: number;
    /** Chipboard roll width; 0 = least trim of the stock widths. */
    readonly rollW: number;
    /** Longest sheet off the roll. */
    readonly maxL: number;
    readonly layout: PartitionSheetLayout;
    /** Whole partitions a sheet typed by hand ("sets" layout); 0 = the layout's best. */
    readonly sets: number;
  };
  /** How the partitions go on a pallet (Trello card 56, RL One only). */
  readonly pallet: {
    /** Partitions per pallet as typed; 0 = worked out. */
    readonly perPallet: number;
    /** Partitions in a bundle, a multiple of 5; null = the rates'. */
    readonly bundleQty: number | null;
    /** This job's pallet and stack height, inches; null = the box quotes' rates. */
    readonly palletW: number | null;
    readonly palletL: number | null;
    readonly loadHeight: number | null;
  };
  readonly wastePct: number;
  readonly gpPct: number;
  readonly discountPct: number;
  /** Material from the sheets to order (incl. overs) instead of the sheet area per piece. */
  readonly costFromSheets: boolean;
  readonly orderSheets: ReadonlyArray<PartitionOrderLine>;
}

// ---------------------------------------------------------------------------------------
// Geometry

export interface PartitionPart {
  readonly key: "long" | "short" | "pad";
  readonly label: string;
  /** Piece size, inches (w = height for partitions). */
  readonly w: number;
  readonly l: number;
  /** Pieces per partition. */
  readonly ppu: number;
  /** Sq ft of one piece. */
  readonly sq: number;
  readonly lay: PartitionPieceLayout | null;
}

export interface PartitionGeometry {
  readonly cell: PartitionCell;
  readonly L: number;
  readonly W: number;
  readonly H: number;
  readonly long: number;
  readonly short: number;
  /** Sq ft per partition (with trim and waste). */
  readonly sqft: number;
  /** Pieces per partition. */
  readonly pieces: number;
  readonly parts: ReadonlyArray<PartitionPart>;
  readonly mode: "roll" | "stock" | "custom" | "manual";
  /**
   * Whole partitions on one sheet ("sets" layout, not a pad, not typed by hand): the sheet and
   * sets a sheet. null otherwise.
   */
  readonly set: PartitionSetLayout | null;
  /** Every part laid out (or, with sets, at least one set fits). */
  readonly laid: boolean;
  readonly waste: number;
  readonly pieceSqft: number;
  readonly ruleLarge: number;
  readonly ruleSmall: number;
  readonly cellsAlong: number;
  readonly cellsAcross: number;
}

/** Inches to four places: a size from millimetres or a cell falls between sixteenths. */
const inText = (v: number) => String(r4(num(v)));
const div = (a: number, b: number) => (b && Number.isFinite(b) ? a / b : 0);
const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money4Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});
const money = (v: number, dp = 2) =>
  `${v < 0 ? "-" : ""}$${(dp === 4 ? money4Format : money2Format).format(Math.abs(v))}`;
const money4 = (v: number) => money(v, Math.abs(v) < 10 ? 4 : 2);

/** Chipboard is cut off the roll; corrugated from stock or custom sheets. */
const sheetModeOf = (I: PartitionInputs): PartitionGeometry["mode"] => {
  if (I.sheet.mode !== "stock" && I.sheet.mode !== "custom") return "manual";
  return I.material !== "board" ? "roll" : I.sheet.mode;
};

const cellOf = (I: PartitionInputs, R: PartitionRates): PartitionCell => {
  if (I.cellType === "custom") {
    return {
      name: "Custom",
      long: num(I.custom.long),
      short: num(I.custom.short),
      manual: num(I.custom.manual),
    };
  }
  const cells = R.cells;
  return (
    cells.find((c) => c.name === I.cellType) ??
    cells[PARTITION_DEFAULT_CELL_INDEX] ??
    defaultPartitionRates().cells[PARTITION_DEFAULT_CELL_INDEX] ?? {
      name: "?",
      long: 0,
      short: 0,
      manual: 0,
    }
  );
};

/**
 * Whole partitions on one sheet: the "sets" layout, for a partition (a pad is one piece). Pieces
 * typed by hand keep a sheet line each when the layout is "pieces", one line for the set otherwise.
 */
const setsLayoutOf = (I: PartitionInputs, cell: PartitionCell) =>
  I.sheet.layout === "sets" && !cell.pad;

/** The quote is laid out (or typed) as whole partitions on one sheet. */
export const partitionUsesSets = (I: PartitionInputs, R: PartitionRates) =>
  setsLayoutOf(I, cellOf(I, R));

export const partitionGeometry = (I: PartitionInputs, R: PartitionRates): PartitionGeometry => {
  const cell = cellOf(I, R);
  const f = numOr(R.metricFactor, 0.03937);
  const L = I.metric ? num(I.mmL) * f : num(I.L);
  const W = I.metric ? num(I.mmW) * f : num(I.W);
  const H = I.metric ? num(I.mmH) * f : num(I.H);
  const long = num(cell.long);
  const short = num(cell.short);
  const mode = sheetModeOf(I);
  const waste = Math.max(0, num(I.wastePct));
  const wf = 1 + waste / 100;
  const raw: ReadonlyArray<Omit<PartitionPart, "sq" | "lay">> = cell.pad
    ? [{ key: "pad", label: "Pads", w: W, l: L, ppu: 1 }]
    : [
        { key: "long", label: "Long pieces", w: H, l: L, ppu: long },
        { key: "short", label: "Short pieces", w: H, l: W, ppu: short },
      ];
  const SW = num(I.sheet.stockW);
  const SL = num(I.sheet.stockL);
  const rw = num(I.sheet.rollW) > 0 ? [num(I.sheet.rollW)] : R.rollWidths;
  const maxL = num(I.sheet.maxL) > 0 ? num(I.sheet.maxL) : numOr(R.maxSheetL, 80);
  const sets = setsLayoutOf(I, cell);
  const parts: ReadonlyArray<PartitionPart> = raw.map((p) => ({
    ...p,
    sq: (p.w * p.l) / 144,
    lay:
      mode === "manual" || sets
        ? null
        : mode === "roll"
          ? partitionRollLayout(p.w, p.l, rw, maxL)
          : partitionSheetLayout(p.w, p.l, SW, SL, mode),
  }));
  const pieceArea = cell.pad ? L * W : L * H * long + W * H * short;
  const typed = Math.max(0, Math.round(num(I.sheet.sets)));
  const setPieces: PartitionSetPieces = { h: H, longL: L, longN: long, shortL: W, shortN: short };
  const set =
    !sets || mode === "manual"
      ? null
      : mode === "roll"
        ? partitionSetsOnRoll(setPieces, rw, maxL, typed)
        : mode === "stock"
          ? partitionSetsOnSheet(setPieces, SW, SL, typed)
          : partitionSetsCustom(setPieces, SW, SL, typed);
  const laid =
    set !== null
      ? set.sets > 0
      : mode !== "manual" && parts.every((p) => p.lay !== null && p.lay.up > 0);
  // Sets: the sheet's area ÷ sets + waste. Stock / custom / roll: the sheet area each piece uses
  // (trim included) + waste; manual: piece area + waste.
  const sqft =
    set !== null && laid
      ? (((set.sheetW * set.sheetL) / set.sets) * wf) / 144
      : laid
        ? (parts.reduce((a, p) => {
            const lay = p.lay as PartitionPieceLayout;
            return a + (p.ppu * lay.sheetW * lay.sheetL) / lay.up;
          }, 0) *
            wf) /
          144
        : (pieceArea * wf) / 144;
  return {
    cell,
    L,
    W,
    H,
    long,
    short,
    sqft,
    pieces: cell.pad ? 1 : long + short,
    parts,
    mode,
    set,
    laid,
    waste,
    pieceSqft: pieceArea / 144,
    ruleLarge: 2 * L + 2 * H + H * short,
    ruleSmall: 2 * W + 2 * H + H * long,
    cellsAlong: cell.pad ? 0 : short + 1,
    cellsAcross: cell.pad ? 0 : long + 1,
  };
};

// ---------------------------------------------------------------------------------------
// Machines

type MachinesOn = Readonly<Record<PartitionMachineKey | "strip", boolean>>;

/** Round 18: chipboard is always die cut. */
const chipDieCut = (I: PartitionInputs) => I.material !== "board";

export const partitionMachinesOn = (I: PartitionInputs): MachinesOn => {
  const dc = I.diecut || chipDieCut(I) ? (I.dcMachine === "flatbed" ? "flatbed" : "rotary") : null;
  return {
    sheeter: I.sheeter,
    guillotine: I.guillotine,
    slotter: I.slotter,
    rotary: dc === "rotary",
    flatbed: dc === "flatbed",
    strip: dc !== null && I.strip,
  };
};

const isDW = (I: PartitionInputs) => I.material === "board" && I.board.wall === "DW";
const machSpeed = (mc: PartitionMachine, dw: boolean) =>
  dw && num(mc.pcsHrDW) > 0 ? num(mc.pcsHrDW) : num(mc.pcsHr);
/** $ per piece / sheet / partition (rl-erp PART Hourly row 20). */
export const partitionMachPerPc = (mc: PartitionMachine, ben: number, dw: boolean) =>
  mc.perPc !== null && mc.perPc !== undefined && Number.isFinite(Number(mc.perPc))
    ? Number(mc.perPc)
    : div(num(mc.wages) * (mc.noBen ? 1 : 1 + ben) + num(mc.machine), machSpeed(mc, dw));
/** Set-up $ per run (PART Hourly rows 16/17). */
export const partitionMachSetup = (mc: PartitionMachine, ben: number) =>
  num(mc.setupHrs) *
  (mc.setupRate === null || mc.setupRate === undefined
    ? num(mc.wages) * (mc.noBen ? 1 : 1 + ben)
    : num(mc.setupRate));

/**
 * Round 20: the slotter is set up once for the long pieces and once for the short ones, unless
 * the partition is square with the same number of slots both ways. Pads have one piece.
 */
export const partitionSlotterSetups = (g: PartitionGeometry) =>
  !g.cell.pad && !(Math.abs(g.L - g.W) < 1e-6 && g.long === g.short) ? 2 : 1;

/** Older machines first in rl-erp, so its sums stay exact; the order matters for float equality. */
const COST_ORDER: ReadonlyArray<PartitionMachineKey> = [
  "slotter",
  "guillotine",
  "sheeter",
  "rotary",
  "flatbed",
];

// ---------------------------------------------------------------------------------------
// Sheets to order

const boardLabelOf = (I: PartitionInputs, ctx: QuotingContext) =>
  I.material === "board" ? ctx.board.label(I.board) : I.chipLabel || "Chipboard";

/** The one sheet line of the "sets" layout. */
export const PARTITION_SET_KEY = "set";

/**
 * One order line per piece type, or one for the whole partitions ("sets"); stored lines keep
 * the estimator's size, up and overs.
 */
export const partitionOrderLines = (
  I: PartitionInputs,
  g: PartitionGeometry,
  ctx: QuotingContext,
): ReadonlyArray<SheetLine> => {
  const boardLabel = boardLabelOf(I, ctx);
  const oversOf = (x: PartitionOrderLine | undefined) =>
    x !== undefined && x.oversPct !== null && Number.isFinite(x.oversPct)
      ? Math.max(0, x.oversPct)
      : Math.max(0, num(ctx.settings.oversPct));
  if (setsLayoutOf(I, g.cell)) {
    const x = I.orderSheets.find((o) => o.key === PARTITION_SET_KEY);
    const auto = x === undefined || x.auto;
    const lay = auto && g.set !== null && g.set.sets > 0 ? g.set : null;
    // Typed by hand with nothing typed yet: one row of a partition's pieces end to end.
    const rowL = g.long * g.L + g.short * g.W;
    return [
      {
        key: PARTITION_SET_KEY,
        label: "Whole partitions",
        sheetW: lay ? lay.sheetW : auto ? g.H : num(x?.sheetW),
        sheetL: lay ? lay.sheetL : auto ? rowL : num(x?.sheetL),
        up: lay ? lay.sets : Math.max(1, Math.round(numOr(x?.up, 1))),
        piecesPerUnit: 1,
        oversPct: oversOf(x),
        boardLabel,
        pieceSqft: g.pieceSqft,
      },
    ];
  }
  return g.parts.map((p) => {
    const x = I.orderSheets.find((o) => o.key === p.key);
    const auto = x === undefined || x.auto;
    const lay = auto && p.lay !== null && p.lay.up > 0 ? p.lay : null;
    const oversPct = oversOf(x);
    return {
      key: p.key,
      label: p.label,
      sheetW: lay ? lay.sheetW : auto ? p.w : num(x?.sheetW),
      sheetL: lay ? lay.sheetL : auto ? p.l : num(x?.sheetL),
      up: lay ? lay.up : Math.max(1, Math.round(numOr(x?.up, 1))),
      piecesPerUnit: p.ppu,
      oversPct,
      boardLabel,
      pieceSqft: p.sq,
    };
  });
};

const sizeText = (w: number, l: number) => (w > 0 && l > 0 ? `${inText(w)} × ${inText(l)}` : "—");
const upText = (u: number) =>
  `${Math.abs(u - Math.round(u)) < 1e-9 ? String(Math.round(u)) : String(Math.round(u * 100) / 100)} up`;

/** "4 up on 40 × 54 · 4 rows of 2 long + 3 short · no trim". */
export const partitionSetText = (lay: PartitionSetLayout) =>
  `${lay.sets} up on ${inText(lay.sheetW)} × ${inText(lay.sheetL)}${
    lay.roll ? ` from a ${inText(num(lay.rollW))}" roll` : ""
  } · ${partitionStripsText(lay)}, rows ${lay.run === "length" ? "along the Length" : "across the Width"}${
    lay.trimPct > 0.05 ? ` · trim ${lay.trimPct.toFixed(1)}%` : " · no trim"
  }`;

const layText = (p: PartitionPart) => {
  const lay = p.lay as PartitionPieceLayout;
  return `${lay.up} up (${lay.cols} × ${lay.rows}) on ${inText(lay.sheetW)} × ${inText(lay.sheetL)}${
    lay.roll ? ` from a ${inText(num(lay.rollW))}" roll` : ""
  }${lay.trimPct > 0.05 ? ` · trim ${lay.trimPct.toFixed(1)}%` : " · no trim"}`;
};

// ---------------------------------------------------------------------------------------
// Cell size

/** Round 17/18: approximate cell size from the box size, cell count and thickness. */
export const partitionCellSize = (
  I: PartitionInputs,
  g: PartitionGeometry,
  R: PartitionRates,
  ctx: QuotingContext,
) => {
  const CAL = R.cal;
  let cal = num(CAL.chip) || 0.0625;
  if (I.material === "board") {
    const f = String(I.board.flute ?? "").toUpperCase();
    // The boxes' allowance table (the same calipers the boxes use), when it has been saved.
    const boxes = ctx.savedRates("boxes");
    const A =
      typeof boxes === "object" && boxes !== null && "allow" in boxes
        ? ((boxes as { allow?: unknown }).allow as Record<string, { cal?: unknown }> | undefined)
        : undefined;
    const isObj = (v: unknown): v is { cal?: unknown } => typeof v === "object" && v !== null;
    const key = (A && isObj(A[f])) || CAL[f] !== undefined ? f : isDW(I) ? "BC" : "C";
    const fromA = A && isObj(A[key]) ? num(A[key]?.cal) : 0;
    cal = fromA > 0 ? fromA : num(CAL[key]);
  }
  return {
    l: div(g.L - g.short * cal, g.short + 1),
    w: div(g.W - g.long * cal, g.long + 1),
    cal,
  };
};

// ---------------------------------------------------------------------------------------
// Pallet

/**
 * How the partitions go on a pallet (`partition/pallet.ts`): assembled partitions collapsed
 * flat, or pads flat, in bundles of the quote's bundle quantity on the box quotes' pallet. A
 * partition shipped knocked down has no worked-out pallet: only a typed quantity per pallet.
 * null when there is nothing to show.
 */
export const partitionPalletOf = (
  I: PartitionInputs,
  g: PartitionGeometry,
  R: PartitionRates,
  ctx: QuotingContext,
): PartitionPallet | null => {
  const typed = Math.max(0, num(I.pallet.perPallet));
  const cal = partitionCellSize(I, g, R, ctx).cal;
  const shipped = g.cell.pad
    ? { w: g.W, l: g.L, thickness: cal }
    : I.assembly
      ? collapsedPartition({
          L: g.L,
          W: g.W,
          H: g.H,
          long: g.long,
          short: g.short,
          caliper: cal,
          boardsPerPiece: numOr(R.collapsedBoardsPerPiece, 1),
        })
      : null;
  if (shipped === null && !(typed > 0)) return null;
  const B = boxesRates(ctx.savedRates("boxes"));
  return partitionPallet(
    shipped ?? { w: 0, l: 0, thickness: 0 },
    I.pallet.bundleQty ?? numOr(R.bundleQty, 25),
    {
      pallet: {
        w: num(I.pallet.palletW) > 0 ? num(I.pallet.palletW) : num(B.palletWidthIn),
        l: num(I.pallet.palletL) > 0 ? num(I.pallet.palletL) : num(B.palletLengthIn),
      },
      overhang: num(B.palletOverhangIn),
      maxHeight:
        num(I.pallet.loadHeight) > 0 ? num(I.pallet.loadHeight) : num(B.palletLoadHeightIn),
      trailer: { w: num(B.truckWidthIn), l: num(B.truckLengthIn) },
      palletsHigh: num(B.palletsHigh),
    },
    typed,
  );
};

// ---------------------------------------------------------------------------------------
// Pricing

interface ColSpec {
  readonly key: string;
  readonly label: string;
  readonly qty: number;
  /** Sq ft column: its bracket. */
  readonly bracket: number | null;
  readonly bIdx: number;
}

interface Ctx {
  readonly I: PartitionInputs;
  readonly R: PartitionRates;
  readonly ctx: QuotingContext;
  readonly g: PartitionGeometry;
  readonly lines: ReadonlyArray<SheetLine>;
  readonly on: MachinesOn;
  readonly ben: number;
  readonly dw: boolean;
  readonly sheetsPer: number;
  readonly slotN: number;
  readonly setupTotal: number;
  readonly perMach: Readonly<Record<PartitionMachineKey, number>>;
  readonly strip: number;
  readonly assembly: number;
  readonly gp: number;
  readonly disc: number;
  readonly usd: number;
  readonly fromSheets: boolean;
  readonly pallet: PartitionPallet | null;
}

interface Priced {
  readonly column: CalcColumn;
  readonly bp: BoardResolution | null;
  readonly boardWarnings: ReadonlyArray<string>;
  readonly anySetupCharge: boolean;
}

const prepare = (I: PartitionInputs, ctx: QuotingContext): Ctx => {
  const R = partitionRates(ctx);
  const g = partitionGeometry(I, R);
  const lines = partitionOrderLines(I, g, ctx);
  const on = partitionMachinesOn(I);
  const ben = benefitsTotal(ctx.settings);
  const dw = isDW(I);
  const sheetsPer = lines.reduce(
    (a, l) => a + div(num(l.piecesPerUnit), Math.max(1, numOr(l.up, 1))),
    0,
  );
  const slotN = partitionSlotterSetups(g);
  const M = R.machines;
  const setupTotal = COST_ORDER.reduce(
    (a, k) =>
      a + (on[k] && M[k] ? partitionMachSetup(M[k], ben) * (k === "slotter" ? slotN : 1) : 0),
    0,
  );
  const perMach = Object.fromEntries(
    COST_ORDER.map((k) => {
      const mc = M[k];
      const per = mc?.basis === "partition" ? 1 : mc?.basis === "sheet" ? sheetsPer : g.pieces;
      return [k, on[k] && mc ? partitionMachPerPc(mc, ben, dw) * per : 0];
    }),
  ) as Record<PartitionMachineKey, number>;
  return {
    I,
    R,
    ctx,
    g,
    lines,
    on,
    ben,
    dw,
    sheetsPer,
    slotN,
    setupTotal,
    perMach,
    strip: on.strip
      ? numOr(R.stripPerPc, 0.05) * Math.max(1, Math.round(numOr(I.stripDiff, 1))) * g.pieces
      : 0,
    assembly: I.assembly ? num(g.cell.manual) : 0,
    gp: Math.min(0.95, Math.max(0, numOr(I.gpPct, R.gpPct) / 100)),
    disc: Math.max(0, Math.min(100, num(I.discountPct))) / 100,
    usd: num(ctx.settings.usdSell) > 0 ? num(ctx.settings.usdSell) : 1.32,
    fromSheets: I.costFromSheets,
    pallet: partitionPalletOf(I, g, R, ctx),
  };
};

const chipPrice = (I: PartitionInputs, R: PartitionRates, idx: number) => {
  const p = I.chipPrices.length ? I.chipPrices : R.chip.prices;
  const v = p[idx];
  return v === undefined || !Number.isFinite(v) ? num(p[p.length - 1]) : v;
};

/** Your own $/MSF, 0 when none is in use: a board typed on the quote carries its own price. */
const typedMsf = (I: PartitionInputs) => (I.board.custom ? 0 : num(I.msfOverride));

/** Why the books gave the board no usable price. */
const unpricedWhy = (bp: BoardResolution) =>
  bp.ok ? "the price book gives $0/MSF" : (bp.reason ?? "no price book prices it");

/** Resolves the board, or the manual $/MSF; warnings when the books cannot price it. */
const boardPrice = (
  I: PartitionInputs,
  ctx: QuotingContext,
  spec: BoardSpec,
  msf: number,
): {
  ok: boolean;
  perMSF: number;
  setup: number;
  bp: BoardResolution;
  manual: boolean;
  warnings: ReadonlyArray<string>;
} => {
  const bp = ctx.board.resolve(spec, msf);
  const ov = typedMsf(I);
  if (ov > 0) return { ok: true, perMSF: ov, setup: 0, bp, manual: true, warnings: [] };
  if (bp.ok && Number.isFinite(bp.perMSFCAD) && bp.perMSFCAD > 0) {
    return {
      ok: true,
      perMSF: bp.perMSFCAD,
      setup: num(bp.setupCharge),
      bp,
      manual: false,
      warnings: bp.warnings,
    };
  }
  return {
    ok: false,
    perMSF: 0,
    setup: 0,
    bp,
    manual: false,
    warnings: [`Board price: ${unpricedWhy(bp)} — enter your $/MSF for this board.`],
  };
};

interface SheetSize {
  readonly sheetW: number;
  readonly sheetL: number;
}
/** A sheet as the books price it: its short side is the width. */
const shortSideFirst = (s: SheetSize): SheetSize => ({
  sheetW: Math.min(s.sheetW, s.sheetL),
  sheetL: Math.max(s.sheetW, s.sheetL),
});

/**
 * The laid-out sheets the board is bought in, each with its share of the partition's board: a
 * book may charge more for a small sheet. Empty when nothing is laid out (typed by hand).
 */
const boardSheets = (
  g: PartitionGeometry,
): ReadonlyArray<{ readonly size: SheetSize; readonly area: number }> => {
  if (!g.laid) return [];
  if (g.set !== null) return [{ size: shortSideFirst(g.set), area: 1 }];
  return g.parts.flatMap((p) =>
    p.lay !== null && p.ppu > 0
      ? [{ size: shortSideFirst(p.lay), area: (p.ppu * p.lay.sheetW * p.lay.sheetL) / p.lay.up }]
      : [],
  );
};

const perPalletOf = (C: Ctx) => C.pallet?.facts.perPallet ?? 0;

const priceColumn = (C: Ctx, c: ColSpec): Priced => {
  const { I, R, ctx, g, lines, perMach } = C;
  const qty = c.qty;
  const sqftTotal = qty * g.sqft;
  const boardWarnings: Array<string> = [];
  let msfPrice = 0;
  let boardSetup = 0;
  let firstBp: BoardResolution | null = null;
  let unpriced: string | null = null;
  let material = 0;
  let orderMsf = 0;
  if (C.fromSheets && qty > 0) {
    const os = lines.map((l) => ({ l, c: sheetOrder(l, qty) }));
    orderMsf = os.reduce((a, o) => a + o.c.msf, 0);
    let total = 0;
    let setupOnce = 0;
    let shown = 0;
    os.forEach((o, i) => {
      let perMSF = 0;
      if (I.material === "board") {
        const size = shortSideFirst(o.l);
        const spec = size.sheetW > 0 ? { ...I.board, ...size } : I.board;
        const r = boardPrice(I, ctx, spec, orderMsf);
        if (r.ok) {
          perMSF = r.perMSF;
          setupOnce = Math.max(setupOnce, r.setup);
        } else unpriced ??= unpricedWhy(r.bp);
        firstBp ??= r.bp;
        boardWarnings.push(...r.warnings);
      } else {
        perMSF = chipPrice(I, R, partitionChipBracketIdx(orderMsf * 1000));
      }
      if (i === 0) shown = perMSF;
      // rl-erp: sheets × sq ft per sheet ÷ 1000 × $/MSF (same order, so the floats match).
      const sqftPerSheet = (o.l.sheetW * o.l.sheetL) / 144;
      total += ((o.c.sheets * sqftPerSheet) / 1000) * perMSF;
    });
    material = total / qty;
    msfPrice = shown;
    boardSetup = I.material === "board" ? setupOnce : 0;
  } else {
    if (I.material === "board") {
      const msf = (c.bracket || sqftTotal) / 1000;
      const sheets = boardSheets(g);
      const prices = (sheets.length ? sheets : [{ size: {}, area: 1 }]).map(({ size, area }) => {
        const r = boardPrice(I, ctx, { ...I.board, ...size }, msf);
        if (r.ok) boardSetup = Math.max(boardSetup, r.setup);
        else unpriced ??= unpricedWhy(r.bp);
        firstBp ??= r.bp;
        boardWarnings.push(...r.warnings);
        return { area, perMSF: r.perMSF };
      });
      // Pieces on sheets of different sizes can differ in price: the average over their board.
      msfPrice = prices.every((p) => p.perMSF === prices[0]?.perMSF)
        ? (prices[0]?.perMSF ?? 0)
        : div(
            prices.reduce((a, p) => a + p.perMSF * p.area, 0),
            prices.reduce((a, p) => a + p.area, 0),
          );
    } else {
      msfPrice = chipPrice(I, R, c.bIdx);
    }
    material = (msfPrice * g.sqft) / 1000;
  }
  const production = div(numOr(R.productionCharge, 50), qty);
  const setup = div(C.setupTotal, qty);
  const bSetup = div(boardSetup, qty);
  // rl-erp's order: production + slotter + guillotine + (bobst + assembler) + assembly + set-up + board set-up + sheeter + die cut + strip.
  const prodPer =
    production +
    perMach.slotter +
    perMach.guillotine +
    C.assembly +
    setup +
    bSetup +
    perMach.sheeter +
    perMach.rotary +
    perMach.flatbed +
    C.strip;
  const total = prodPer + material;
  const own = I.gpByCol?.[c.key];
  const gp = own === undefined ? C.gp : Math.min(0.95, Math.max(0, num(own) / 100));
  const selling = total / (1 - gp);
  const cad = selling * (1 - C.disc);
  const M = R.machines;
  const labourHrs = qty
    ? COST_ORDER.reduce((a, k) => {
        const mc = M[k];
        if (!C.on[k] || !mc) return a;
        const units =
          mc.basis === "partition"
            ? qty
            : mc.basis === "sheet"
              ? qty * C.sheetsPer
              : qty * g.pieces;
        return (
          a + num(mc.setupHrs) * (k === "slotter" ? C.slotN : 1) + div(units, machSpeed(mc, C.dw))
        );
      }, 0) + (I.assembly && C.assembly > 0 ? div(qty * C.assembly, numOr(R.manualHourly, 40)) : 0)
    : 0;
  const orderSheets: ReadonlyArray<OrderSheet> = lines.map((l) => sheetOrder(l, qty));
  const values: Record<string, number | string | null> = {
    nParts: qty,
    msfPrice,
    matPart: material,
    prodCharge: production,
    slotterPc: perMach.slotter,
    guillotinePc: perMach.guillotine,
    assemblyPc: C.assembly,
    setupPart: setup,
    sheeterPc: perMach.sheeter,
    diecutPc: perMach.rotary + perMach.flatbed,
    stripPc: C.strip,
    boardSetupPart: bSetup,
    prodPer,
    costPart: total,
    gpShown: gp * 100,
    selling,
    discountShown: C.disc * 100,
    cadSell: cad,
    orderTotal: cad * qty,
    usdSell: cad / C.usd,
    labourOnly: selling - material,
    bracketLabel: PARTITION_CHIP_BRACKETS[c.bIdx] ?? "",
    orderMsf: orderSheets.reduce((a, x) => a + x.msf, 0),
    // Not prices: how many pallets the column's quantity takes.
    pallets: perPalletOf(C) > 0 && qty > 0 ? Math.ceil(qty / perPalletOf(C) - 1e-9) : null,
  };
  for (const o of orderSheets) values[`os_${o.key}`] = o.sheets;
  return {
    column: {
      key: c.key,
      label: c.label,
      qty,
      sqft: sqftTotal,
      msf: C.fromSheets ? orderMsf : sqftTotal / 1000,
      costPerPc: total,
      pricePerPc: cad,
      total: cad * qty,
      marginPct: marginOf(cad, total),
      gpPct: gp * 100,
      labourHrs,
      values,
      orderSheets,
      ...(unpriced === null || !(qty > 0) ? {} : { unpriced }),
    },
    bp: firstBp,
    boardWarnings,
    anySetupCharge: bSetup !== 0,
  };
};

const columnSpecs = (I: PartitionInputs, g: PartitionGeometry): ReadonlyArray<ColSpec> => {
  const out: Array<ColSpec> = [];
  if (I.columns.mode === "sqft") {
    if (I.columns.small?.show !== false && I.columns.small !== undefined) {
      out.push({
        key: "small",
        label: "<5,000 sq ft",
        qty: Math.max(0, Math.round(num(I.columns.small.qty))),
        bracket: null,
        bIdx: 0,
      });
    }
    for (const v of I.columns.values) {
      const s = num(v);
      if (!(s > 0)) continue;
      out.push({
        key: `s${s}`,
        label: columnLabel("sqft", s),
        qty: g.sqft > 0 ? Math.ceil(s / g.sqft - 1e-9) : 0,
        bracket: s,
        bIdx: partitionChipBracketIdx(s),
      });
    }
  } else {
    const seen = new Set<number>();
    for (const v of I.columns.values) {
      const q = Math.round(num(v));
      if (!(q > 0) || seen.has(q)) continue;
      seen.add(q);
      out.push({
        key: `q${q}`,
        label: columnLabel("qty", q),
        qty: q,
        bracket: null,
        bIdx: partitionChipBracketIdx(q * g.sqft),
      });
    }
  }
  return out;
};

const qtySpec = (q: number, g: PartitionGeometry): ColSpec => ({
  key: `q${q}`,
  label: columnLabel("qty", q),
  qty: q,
  bracket: null,
  bIdx: partitionChipBracketIdx(q * g.sqft),
});

interface FullCalc {
  readonly C: Ctx;
  readonly result: CalcResult;
  readonly priced: ReadonlyArray<Priced>;
}

const calcFull = (I: PartitionInputs, ctx: QuotingContext, nested: boolean): FullCalc => {
  const C = prepare(I, ctx);
  const { R, g, lines, on } = C;
  const warnings: Array<string> = [];
  if (!(g.sqft > 0)) warnings.push("Enter the partition dimensions to price this.");
  const specs = columnSpecs(I, g);
  if (!specs.length) warnings.push("Add at least one price column.");
  const typedSets = Math.max(0, Math.round(num(I.sheet.sets)));
  if (g.set !== null && !(g.set.sets > 0)) {
    const where =
      g.mode === "roll"
        ? "off the roll — check the roll width and longest sheet"
        : `on the ${inText(I.sheet.stockW)} × ${inText(I.sheet.stockL)} sheet — enter a larger stock sheet`;
    warnings.push(
      typedSets > 0
        ? `${intText(typedSets)} whole partitions don’t fit ${where}, or type fewer a sheet.`
        : `A whole partition (${g.long} long and ${g.short} short pieces ${inText(g.H)} high) doesn’t fit ${where}.`,
    );
  }
  if (g.mode !== "manual" && g.set === null) {
    for (const p of g.parts) {
      if (p.lay && p.lay.up > 0) continue;
      warnings.push(
        `${p.label} (${inText(p.w)} × ${inText(p.l)}) don’t fit ${
          g.mode === "roll"
            ? "on the roll width / sheet length — check the roll width and longest sheet."
            : `on the ${inText(I.sheet.stockW)} × ${inText(I.sheet.stockL)} sheet — enter a larger stock sheet.`
        }`,
      );
    }
  }
  if (C.fromSheets) {
    for (const l of lines) {
      if (!(l.sheetW * l.sheetL > 0)) warnings.push(`${l.label}: enter the sheet size to order.`);
      else if (num(l.pieceSqft) * l.up > (l.sheetW * l.sheetL) / 144 + 1e-9) {
        warnings.push(
          `${l.label}: ${l.up} up of a ${(num(l.pieceSqft) * 144).toFixed(1)} sq in piece does not fit on a ${sizeText(l.sheetW, l.sheetL)} sheet — check the number up.`,
        );
      }
    }
  }
  const priced = specs.map((s) => priceColumn(C, s));
  const boardWarn = new Set<string>();
  for (const p of priced) for (const w of p.boardWarnings) boardWarn.add(w);
  warnings.push(...boardWarn);
  const anySetupCharge = priced.some((p) => p.anySetupCharge);
  const firstBoard = priced.find((p) => p.bp?.ok)?.bp ?? null;

  const rows: Array<CalcRow> = [
    { key: "nParts", label: "Partitions required", fmt: "int", section: "Material" },
    ...lines.map(
      (l): CalcRow => ({
        key: `os_${l.key}`,
        label: `Sheets to order${lines.length > 1 || l.label !== "Sheet" ? ` — ${l.label}` : ""} ${sizeText(l.sheetW, l.sheetL)} · ${upText(l.up)}`,
        fmt: "int",
      }),
    ),
    {
      key: "msfPrice",
      label: C.fromSheets ? "Material cost / MSF (ordered sheets)" : "Material cost / MSF",
      fmt: "money",
    },
    {
      key: "matPart",
      label: C.fromSheets
        ? "Material / partition — from ordered sheets"
        : "Material cost / partition",
      fmt: "money4",
    },
    { key: "prodCharge", label: "Production costs", fmt: "money4", section: "Production" },
  ];
  if (on.sheeter) rows.push({ key: "sheeterPc", label: "Sheeter", fmt: "money4" });
  if (on.guillotine) rows.push({ key: "guillotinePc", label: "Guillotine", fmt: "money4" });
  if (on.slotter) rows.push({ key: "slotterPc", label: "Slotter", fmt: "money4" });
  if (on.rotary || on.flatbed) {
    rows.push({
      key: "diecutPc",
      label: on.flatbed ? "Flatbed die cutter" : "Rotary die cutter",
      fmt: "money4",
    });
  }
  if (on.strip) rows.push({ key: "stripPc", label: "Stripping", fmt: "money4" });
  if (I.assembly) rows.push({ key: "assemblyPc", label: "Assembly", fmt: "money4" });
  rows.push({ key: "setupPart", label: "Set-up charge", fmt: "money4" });
  if (anySetupCharge) {
    rows.push({ key: "boardSetupPart", label: "Board supplier set-up", fmt: "money4" });
  }
  rows.push(
    { key: "prodPer", label: "Production cost / partition", fmt: "money4" },
    { key: "costPart", label: "Total cost / partition", fmt: "money4", strong: true },
    { key: "gpShown", label: "Gross profit", fmt: "pct", section: "Price" },
    { key: "selling", label: "Selling price", fmt: "money4" },
  );
  if (C.disc > 0) rows.push({ key: "discountShown", label: "Less discount", fmt: "pct" });
  rows.push(
    { key: "cadSell", label: "CAD selling price / partition", fmt: "money4", strong: true },
    { key: "orderTotal", label: "Order total", fmt: "money", strong: true },
    { key: "usdSell", label: `US$ selling price (÷ ${C.usd})`, fmt: "money4" },
    { key: "labourOnly", label: "Labour-only sell", fmt: "money4" },
  );
  if (perPalletOf(C) > 0) {
    rows.push({
      key: "pallets",
      label: `Pallets (${intText(perPalletOf(C))} per pallet)`,
      fmt: "int",
      section: "Shipping",
    });
  }

  const summary: Array<{ label: string; value: string }> = [
    {
      label: "Partition",
      value:
        g.cell.name +
        (g.cell.pad
          ? ""
          : ` — ${g.cellsAlong} × ${g.cellsAcross} cells, ${g.long} long + ${g.short} short pieces`),
    },
    {
      label: "Size (L × W × H)",
      value: `${inText(g.L)} × ${inText(g.W)} × ${inText(g.H)} in${
        I.metric
          ? ` (from ${num(I.mmL)} × ${num(I.mmW)} × ${num(I.mmH)} mm × ${numOr(R.metricFactor, 0.03937)})`
          : ""
      }`,
    },
    { label: "Sq ft per partition", value: g.sqft.toFixed(4) },
    {
      label: "Material method",
      value: C.fromSheets
        ? "ordered sheets incl. overs (Cost from ordered sheets)"
        : g.set !== null && g.laid
          ? `sheet area ÷ partitions a sheet incl. trim + ${g.waste}% waste`
          : g.laid
            ? `sheet area per piece incl. trim + ${g.waste}% waste`
            : `piece area + ${g.waste}% waste${g.mode === "manual" ? " (sheets typed by hand)" : ""}`,
    },
    {
      label: "Material",
      value:
        I.material === "board"
          ? ctx.board.label(I.board) +
            (typedMsf(I) > 0
              ? ` — your $/MSF ${money(typedMsf(I))}`
              : firstBoard
                ? ` — ${firstBoard.label}`
                : "")
          : `${I.chipLabel || "Chipboard / special"} ($/MSF by bracket)`,
    },
  ];
  if (g.set !== null && g.set.sets > 0) {
    summary.push({ label: "Layout — whole partitions", value: partitionSetText(g.set) });
  } else if (g.mode !== "manual") {
    for (const p of g.parts) {
      if (p.lay && p.lay.up > 0) summary.push({ label: `Layout — ${p.label}`, value: layText(p) });
    }
  }
  if (!g.cell.pad && g.cell.name) {
    const cs = partitionCellSize(I, g, R, ctx);
    summary.push({ label: "Cell size (about)", value: `${inText(cs.l)} × ${inText(cs.w)} in` });
  }
  if (on.rotary || on.flatbed) {
    const dc = num(I.dieCost);
    summary.push({
      label: "Cutting die",
      value: I.dieToConfirm
        ? "to be confirmed, billed separately"
        : dc > 0
          ? `${money(dc)} one-time, billed separately`
          : "enter the die cost (or 0 for an existing die)",
    });
  }
  if (!I.assembly) summary.push({ label: "Assembly", value: "shipped knocked down (unassembled)" });
  for (const l of lines) {
    summary.push({
      label: `Order — ${l.label}`,
      value: `${sizeText(l.sheetW, l.sheetL)} · ${upText(l.up)}${
        l.key === PARTITION_SET_KEY ? " (whole partitions)" : ""
      }${
        l.piecesPerUnit !== 1 ? ` · ${l.piecesPerUnit} per partition` : ""
      }${l.oversPct > 0 ? ` · +${l.oversPct}% overs` : ""}`,
    });
  }
  if (!g.cell.pad) {
    summary.push(
      { label: "Rule inches — large piece", value: `${inText(g.ruleLarge)}"` },
      { label: "Rule inches — small piece", value: `${inText(g.ruleSmall)}"` },
    );
  }
  if (on.slotter && !g.cell.pad) {
    summary.push({
      label: "Slotter set-ups",
      value:
        C.slotN === 2
          ? "2 — long and short pieces are set up separately"
          : "1 — square, same slots both ways",
    });
  }
  summary.push(
    { label: "Set-up charges", value: `${money(C.setupTotal)} per run` },
    { label: "US$ rate", value: `CAD ÷ ${C.usd}` },
  );
  if (C.pallet !== null) {
    summary.push({ label: "Pallet", value: partitionPalletText(C.pallet) });
  }

  const oneTime: Array<OneTimeCharge> = [];
  if (on.rotary || on.flatbed) {
    oneTime.push(
      ...oneTimeCharge(
        { key: "die", label: "Cutting die (one-time)", kind: "die" },
        num(I.dieCost),
        I.dieToConfirm,
      ),
    );
  }

  const result: CalcResult = {
    columns: priced.map((p) => p.column),
    rows,
    summary,
    warnings,
    nearBreaks: nested ? [] : nearBreakList(C, priced),
    oneTime,
    alternatives: nested ? [] : sheetAlternative(C, priced),
    ...(C.pallet === null ? {} : { pallet: C.pallet.facts }),
  };
  return { C, result, priced };
};

/**
 * Round 17: a quantity close to the next material price break (chipboard by total sq ft, or
 * the board book's next tier), offered with its price.
 */
const nearBreakList = (C: Ctx, priced: ReadonlyArray<Priced>): ReadonlyArray<NearBreak> => {
  const { I, g, ctx } = C;
  if (I.columns.mode !== "qty" || !(g.sqft > 0)) return [];
  if (I.material === "board" && typedMsf(I) > 0) return [];
  const pct = num(ctx.settings.nearBreakPct) || 15;
  const out: Array<NearBreak> = [];
  const seen = new Set<number>();
  const existing = new Set(I.columns.values.map((x) => Math.round(num(x))));
  for (const p of priced) {
    const c = p.column;
    if (!(c.qty > 0)) continue;
    const sq = c.qty * g.sqft;
    let next: number | null = null;
    let tier = "";
    let who = "";
    if (I.material === "board") {
      const bp = p.bp;
      if (!bp?.ok || !bp.nextTier) continue;
      next = bp.nextTier.minMsf * 1000;
      if (!(next > sq + 1e-6)) continue;
      tier = bp.nextTier.label;
      who = bp.supplier || "the supplier";
    } else {
      const b = PARTITION_CHIP_BREAKS.find((x) => x > sq + 1e-6);
      if (b === undefined) continue;
      next = b;
      tier = `${intText(b)} sq ft`;
      who = "chipboard";
    }
    if ((next - sq) / next > pct / 100) continue;
    const qty = Math.ceil(next / g.sqft - 1e-9);
    if (seen.has(qty) || existing.has(qty)) continue;
    seen.add(qty);
    const at = priceColumn(C, qtySpec(qty, g)).column;
    out.push({
      columnKey: c.key,
      qty,
      pricePerPc: at.pricePerPc,
      note: `${intText(c.qty)} partitions is close to the ${who} ${tier} break. ${intText(qty)} (+${intText(qty - c.qty)}) reach it: ${money4(at.pricePerPc)} each vs ${money4(c.pricePerPc)}.`,
    });
  }
  return out;
};

/** Round 17: price the other corrugated sheet choice (stock ↔ custom no-trim), offered where cheaper. */
const sheetAlternative = (C: Ctx, priced: ReadonlyArray<Priced>): ReadonlyArray<Alternative> => {
  const { I, g, ctx } = C;
  if (!(g.mode === "stock" || g.mode === "custom") || !g.laid) return [];
  const other = g.mode === "custom" ? "stock" : "custom";
  const noTrim =
    g.set !== null ? g.set.trimPct < 0.05 : g.parts.every((p) => (p.lay?.trimPct ?? 0) < 0.05);
  if (other === "custom" && noTrim) return [];
  const sheet = { ...I.sheet, mode: other } as const;
  const otherSet = g.set !== null ? partitionGeometry({ ...I, sheet }, C.R).set : null;
  const sub = calcFull({ ...I, sheet }, ctx, true).result;
  const prices: Record<string, number> = {};
  let better = false;
  priced.forEach((p, i) => {
    const o = sub.columns[i];
    if (!o || !(p.column.qty > 0)) return;
    prices[p.column.key] = o.pricePerPc;
    if ((p.column.pricePerPc - o.pricePerPc) * p.column.qty > 0.005) better = true;
  });
  if (!better) return [];
  const label =
    otherSet !== null
      ? other === "custom"
        ? `Custom sheet ${inText(otherSet.sheetW)} × ${inText(otherSet.sheetL)}, ${otherSet.sets} up`
        : `Stock sheet ${inText(I.sheet.stockW)} × ${inText(I.sheet.stockL)}, ${otherSet.sets} up`
      : other === "custom"
        ? `Custom sheets (${g.parts
            .map(
              (p) =>
                `${inText(num(p.lay?.custom?.sheetW))} × ${inText(num(p.lay?.custom?.sheetL))}`,
            )
            .join(", ")})`
        : `Stock sheet ${inText(I.sheet.stockW)} × ${inText(I.sheet.stockL)}`;
  return [{ key: `sheet-${other}`, label, pricePerPc: prices, patch: { sheet } }];
};

// ---------------------------------------------------------------------------------------
// Inputs

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const numIn = (v: unknown, d: number) => numOr(v, d);
const nullableNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = numOr(v, Number.NaN);
  return Number.isFinite(n) ? n : null;
};

const normalizeBoard = (raw: unknown, d: BoardSpec): BoardSpec => {
  if (!isRecord(raw)) return clone(d);
  const wall = raw.wall === "DW" ? "DW" : raw.wall === "SW" ? "SW" : d.wall;
  const liner =
    raw.liner === "white" || raw.liner === "coated" || raw.liner === "kraft" ? raw.liner : d.liner;
  const upgrades: Record<string, boolean | string> = {};
  if (isRecord(raw.upgrades)) {
    for (const [k, v] of Object.entries(raw.upgrades)) {
      if (typeof v === "boolean" || typeof v === "string") upgrades[k] = v;
    }
  }
  return {
    wall,
    flute: typeof raw.flute === "string" ? raw.flute : raw.flute === null ? null : d.flute,
    grade: str(raw.grade, d.grade),
    liner,
    upgrades,
    supplier: str(raw.supplier, d.supplier),
    ...(Array.isArray(raw.extras)
      ? { extras: raw.extras.filter((x): x is string => typeof x === "string") }
      : {}),
    ...(typeof raw.whiteTo === "string" ? { whiteTo: raw.whiteTo } : {}),
    ...customBoardPart(raw),
  };
};

const partitionDefaults = (ctx: QuotingContext): PartitionInputs => {
  const R = partitionRates(ctx);
  return {
    columns: {
      mode: "qty",
      values: [...R.qtyColumns],
      small: { show: true, qty: numOr(R.smallQty, 3000) },
    },
    cellType: "12 cell - 3 x 4",
    custom: { long: 2, short: 3, manual: 0.1 },
    metric: false,
    L: 12.125,
    W: 8.875,
    H: 13.125,
    mmL: 710,
    mmW: 385,
    mmH: 508,
    material: "chip",
    chipLabel: R.chip.label,
    chipPrices: [...R.chip.prices],
    board: defaultBoardSpec("SW"),
    msfOverride: null,
    // Chipboard: sheeted off the roll, die cut and guillotined.
    sheeter: true,
    slotter: false,
    guillotine: true,
    diecut: false,
    dcMachine: "rotary",
    strip: false,
    stripDiff: 1,
    dieCost: 0,
    assembly: true,
    sheet: {
      mode: "stock",
      stockW: numOr(R.stock.w, 48),
      stockL: numOr(R.stock.l, 80),
      rollW: 0,
      maxL: numOr(R.maxSheetL, 80),
      layout: "sets",
      sets: 0,
    },
    pallet: { perPallet: 0, bundleQty: null, palletW: null, palletL: null, loadHeight: null },
    wastePct: numOr(R.wastePct, 10),
    gpPct: numOr(R.gpPct, 40),
    discountPct: 0,
    costFromSheets: false,
    orderSheets: [],
  };
};

const partitionNormalize = (raw: unknown, ctx: QuotingContext): PartitionInputs => {
  const d = partitionDefaults(ctx);
  if (!isRecord(raw)) return d;
  const custom = isRecord(raw.custom) ? raw.custom : {};
  const sheet = isRecord(raw.sheet) ? raw.sheet : {};
  const pallet = isRecord(raw.pallet) ? raw.pallet : {};
  const positiveOrNull = (v: unknown) => {
    const n = nullableNum(v);
    return n !== null && n > 0 ? n : null;
  };
  const mode =
    sheet.mode === "stock" || sheet.mode === "custom" || sheet.mode === "manual"
      ? sheet.mode
      : d.sheet.mode;
  const chipPrices = Array.isArray(raw.chipPrices)
    ? d.chipPrices.map((v, i) => numIn((raw.chipPrices as Array<unknown>)[i], v))
    : d.chipPrices;
  const orderSheets: Array<PartitionOrderLine> = Array.isArray(raw.orderSheets)
    ? raw.orderSheets.filter(isRecord).map((o) => ({
        key: str(o.key, ""),
        auto: o.auto !== false,
        sheetW: num(o.sheetW),
        sheetL: num(o.sheetL),
        up: Math.max(1, Math.round(numOr(o.up, 1))),
        oversPct: nullableNum(o.oversPct),
      }))
    : [];
  return {
    columns: normalizeColumns(raw.columns, d.columns),
    cellType: str(raw.cellType, d.cellType),
    custom: {
      long: numIn(custom.long, d.custom.long),
      short: numIn(custom.short, d.custom.short),
      manual: numIn(custom.manual, d.custom.manual),
    },
    metric: bool(raw.metric, d.metric),
    L: numIn(raw.L, d.L),
    W: numIn(raw.W, d.W),
    H: numIn(raw.H, d.H),
    mmL: numIn(raw.mmL, d.mmL),
    mmW: numIn(raw.mmW, d.mmW),
    mmH: numIn(raw.mmH, d.mmH),
    material: raw.material === "board" ? "board" : "chip",
    chipLabel: str(raw.chipLabel, d.chipLabel),
    chipPrices,
    board: normalizeBoard(raw.board, d.board),
    msfOverride: nullableNum(raw.msfOverride),
    sheeter: bool(raw.sheeter, d.sheeter),
    guillotine: bool(raw.guillotine, d.guillotine),
    slotter: bool(raw.slotter, d.slotter),
    diecut: bool(raw.diecut, d.diecut),
    dcMachine: raw.dcMachine === "flatbed" ? "flatbed" : "rotary",
    strip: bool(raw.strip, d.strip),
    stripDiff: Math.max(1, Math.min(3, Math.round(numIn(raw.stripDiff, d.stripDiff)))),
    dieCost: Math.max(0, numIn(raw.dieCost, d.dieCost)),
    ...(raw.dieToConfirm === true ? { dieToConfirm: true as const } : {}),
    assembly: bool(raw.assembly, d.assembly),
    sheet: {
      mode,
      stockW: numIn(sheet.stockW, d.sheet.stockW),
      stockL: numIn(sheet.stockL, d.sheet.stockL),
      rollW: Math.max(0, numIn(sheet.rollW, d.sheet.rollW)),
      maxL: numIn(sheet.maxL, d.sheet.maxL),
      // A quote saved before whole partitions on one sheet (Trello card 54) keeps each piece on
      // its own sheet, and so its prices, until someone changes it.
      layout: sheet.layout === "sets" ? "sets" : "pieces",
      sets: Math.max(0, Math.round(numIn(sheet.sets, 0))),
    },
    pallet: {
      perPallet: Math.max(0, Math.round(numIn(pallet.perPallet, 0))),
      bundleQty:
        nullableNum(pallet.bundleQty) === null ? null : partitionBundleQty(num(pallet.bundleQty)),
      palletW: positiveOrNull(pallet.palletW),
      palletL: positiveOrNull(pallet.palletL),
      loadHeight: positiveOrNull(pallet.loadHeight),
    },
    wastePct: Math.max(0, numIn(raw.wastePct, d.wastePct)),
    gpPct: numIn(raw.gpPct, d.gpPct),
    ...gpByColIfAny(raw),
    discountPct: numIn(raw.discountPct, d.discountPct),
    costFromSheets: bool(raw.costFromSheets, d.costFromSheets),
    orderSheets,
  };
};

// ---------------------------------------------------------------------------------------
// Describe and spec

const partitionDescribe = (I: PartitionInputs, ctx: QuotingContext): QuoteDescription => {
  const R = partitionRates(ctx);
  const g = partitionGeometry(I, R);
  const material = boardLabelOf(I, ctx);
  return {
    title: g.cell.pad
      ? `Pad ${inText(g.L)} × ${inText(g.W)}`
      : `${g.cell.name} partition ${inText(g.L)} × ${inText(g.W)} × ${inText(g.H)}`,
    dims: { length: d3n(g.L), width: d3n(g.W), depth: d3n(g.H) },
    dimsAre: "ID",
    lines: [
      `${g.cell.name}${g.cell.pad ? "" : ` partition (${g.cellsAlong} × ${g.cellsAcross} cells)`}, ${inText(g.L)} × ${inText(g.W)} × ${inText(g.H)} in`,
      material,
      I.assembly ? "Assembled" : "Shipped knocked down (unassembled)",
    ],
    boardLabel: material,
    colours: 0,
  };
};
const d3n = (v: number) => Math.round(v * 1000) / 1000;

/** Chipboard off the roll: the rolls behind the sheets to order (none for corrugated). */
export const partitionRollOrders = (
  I: PartitionInputs,
  g: PartitionGeometry,
  R: PartitionRates,
  sheets: ReadonlyArray<OrderSheet>,
): ReadonlyArray<RollOrder> => {
  if (g.mode !== "roll" || I.material === "board") return [];
  const d = defaultPartitionRates().chipRoll;
  const lbPerMSF = numOr(R.chipRoll?.lbPerMSF, d.lbPerMSF);
  const tonLbs = numOr(R.chipRoll?.tonLbs, d.tonLbs) || d.tonLbs;
  const perTon = numOr(R.chipRoll?.perTon, d.perTon);
  const grade = I.chipLabel || R.chip.label || "40pt chipboard";
  const widths = num(I.sheet.rollW) > 0 ? [num(I.sheet.rollW)] : R.rollWidths;
  return sheets
    .filter((s) => s.sheetW > 0 && s.sheetL > 0 && s.sheets > 0)
    .map((s) => {
      const lay = s.key === PARTITION_SET_KEY ? g.set : g.parts.find((p) => p.key === s.key)?.lay;
      const laidW = lay?.roll ? num(lay.rollW) : 0;
      // A sheet typed wider than the roll laid out comes off the narrowest roll that takes it.
      const wider = widths.filter((w) => w >= s.sheetW - 1e-9);
      const rollW =
        laidW > 0 && laidW >= s.sheetW - 1e-9
          ? laidW
          : wider.length > 0
            ? Math.min(...wider)
            : s.sheetW;
      const linFt = (s.sheets * s.sheetL) / 12;
      // Bought by weight at the roll's full width, whatever the sheet is trimmed to.
      const msf = (s.sheets * rollW * s.sheetL) / 144 / 1000;
      const lbs = msf * lbPerMSF;
      return {
        key: s.key,
        label: s.label,
        grade,
        rollW,
        sheetL: s.sheetL,
        sheets: s.sheets,
        linFt: Math.round(linFt),
        msf: d3n(msf),
        lbPerMsf: lbPerMSF,
        lbs: Math.round(lbs),
        tons: d3n(lbs / tonLbs),
        perTon,
      };
    });
};

const rollOrderText = (r: RollOrder) =>
  `${r.key === PARTITION_SET_KEY ? "Sheet" : `Sheet ${r.label.toLowerCase()}`} off a ${r.grade} roll ${inText(r.rollW)}" wide: ${intText(r.sheets)} sheets × ${inText(r.sheetL)} in (${intText(r.linFt)} lin ft, ${r.msf} MSF, about ${intText(r.lbs)} lb). Order by weight: ${r.tons} tons at ${money(r.perTon)}/ton`;

/** Hand stripping speed on the route, sheets per hour (rl-erp's fixed 1,000). */
const STRIP_SHEETS_PER_HOUR = 1000;

const partitionToSpec = (
  I: PartitionInputs,
  column: CalcColumn,
  ctx: QuotingContext,
): SpecDraft => {
  const C = prepare(I, ctx);
  const { R, g, on, dw } = C;
  const M = R.machines;
  // Whole partitions on one sheet: the partition is one item cut from that sheet, as the old
  // system kept it (docs/departures.md), so a step's speed is partitions an hour.
  const asOne = setsLayoutOf(I, g.cell);
  const route: Array<SpecRouteDraft> = [];
  // Which piece each step makes, for a partition converted as a kit of its pieces: one piece
  // ("long", "short"), the assembled partition ("unit"), or every piece cut from sheets (null).
  const stepPiece: Array<"long" | "short" | "unit" | null> = [];
  let forPiece: "long" | "short" | null = null;
  const op = (
    key: string,
    mc: PartitionMachine,
    label: string,
    basis: "sheets" | "pieces",
    setupMinutes = Math.round(num(mc.setupHrs) * 60),
    /** Pieces of a partition each run makes ("pieces" basis), for a speed in partitions. */
    piecesEach = g.pieces,
  ) => {
    stepPiece.push(forPiece);
    route.push({
      machineKey: key,
      label,
      setupMinutes,
      runPerHour: Math.round(
        asOne && basis === "pieces"
          ? div(machSpeed(mc, dw), Math.max(1, piecesEach))
          : machSpeed(mc, dw),
      ),
      basis,
      operators: 1,
      machineCode: mc.machineCode ?? null,
    });
  };
  for (const k of ["sheeter", "guillotine", "slotter", "rotary", "flatbed"] as const) {
    const mc = M[k];
    if (!on[k] || !mc) continue;
    const basis = mc.basis === "sheet" ? "sheets" : "pieces";
    if (k === "slotter" && C.slotN === 2) {
      // Round 20: one slotter set-up (and operation) per piece size.
      for (const [nm, n, len] of [
        ["long", g.long, g.L],
        ["short", g.short, g.W],
      ] as const) {
        if (!(n > 0)) continue;
        forPiece = nm;
        op(
          k,
          mc,
          `${mc.label} — ${nm} pieces ${inText(g.H)} × ${inText(len)}, ${n}/partition`,
          basis,
          Math.round(num(mc.setupHrs) * 60),
          n,
        );
        forPiece = null;
      }
      continue;
    }
    op(
      k,
      mc,
      `${mc.label}${
        mc.basis === "partition"
          ? " — assemble"
          : mc.basis === "sheet"
            ? ` — ${Math.round(C.sheetsPer * 1000) / 1000} sheets/partition`
            : ` — ${g.pieces} pieces/partition`
      }`,
      basis,
    );
    if ((k === "rotary" || k === "flatbed") && on.strip) {
      stepPiece.push(null);
      route.push({
        machineKey: "strip",
        label: `Hand strip waste (difficulty ${Math.max(1, Math.round(numOr(I.stripDiff, 1)))})`,
        setupMinutes: 0,
        runPerHour: STRIP_SHEETS_PER_HOUR,
        basis: "sheets",
        operators: 1,
        machineCode: R.stripMachineCode ?? null,
      });
    }
  }
  if (I.assembly && num(g.cell.manual) > 0) {
    stepPiece.push("unit");
    route.push({
      machineKey: "assembly",
      label: `Manual assembly (${g.cell.name})`,
      setupMinutes: 0,
      runPerHour: Math.round(div(numOr(R.manualHourly, 40), num(g.cell.manual))),
      basis: "pieces",
      operators: 1,
      machineCode: R.manualMachineCode ?? null,
    });
  }
  const material = boardLabelOf(I, ctx);
  const qty = column.qty;
  const sheets =
    column.orderSheets.length > 0 ? column.orderSheets : C.lines.map((l) => sheetOrder(l, qty));
  const layTxt =
    g.set !== null
      ? g.set.sets > 0
        ? [
            `Cut whole partitions, ${g.long} long ${inText(g.H)} × ${inText(g.L)} + ${g.short} short ${inText(g.H)} × ${inText(g.W)} each: ${partitionSetText(g.set)}`,
          ]
        : []
      : g.mode === "manual"
        ? []
        : g.parts
            .filter((p) => p.lay && p.lay.up > 0)
            .map((p) => {
              const lay = p.lay as PartitionPieceLayout;
              return `Cut ${p.label.toLowerCase()} ${inText(p.w)} × ${inText(p.l)}: ${lay.up} up (${lay.cols} × ${lay.rows}) from ${inText(lay.sheetW)} × ${inText(lay.sheetL)}${
                g.mode === "roll"
                  ? ` sheeted from a ${inText(num(lay.rollW))}" roll, trim ${lay.trimPct.toFixed(1)}%`
                  : g.mode === "custom"
                    ? " custom sheet, no trim"
                    : ` stock sheet, trim ${lay.trimPct.toFixed(1)}%`
              }`;
            });
  if (!I.assembly) layTxt.push("Ship knocked down (unassembled)");
  const pallet = C.pallet;
  const perPallet = Math.round(pallet?.facts.perPallet ?? 0);
  if (pallet !== null && perPallet > 0) layTxt.push(`Pallet: ${partitionPalletText(pallet)}`);
  if ((on.rotary || on.flatbed) && I.dieToConfirm) {
    layTxt.push("Die: new die needed");
  } else if ((on.rotary || on.flatbed) && num(I.dieCost) > 0) {
    layTxt.push(`Die: new die needed (quoted ${money(num(I.dieCost))})`);
  }
  // Round 22: chipboard sheets come off rolls, ordered by width and weight.
  const rolls = partitionRollOrders(I, g, R, sheets);
  const orderTxt = [
    ...rolls.map(rollOrderText),
    ...sheets
      .filter((s) => s.sheetW > 0 && !rolls.some((r) => r.key === s.key))
      .map(
        (s) =>
          `Order${s.key === PARTITION_SET_KEY ? "" : ` ${s.label}`}: Sheet ${sizeText(s.sheetW, s.sheetL)} · ${s.boardLabel} · ${upText(s.up)}: ${intText(s.sheets)} sheets${s.oversPct > 0 ? ` (${intText(s.sheetsNet)} + ${s.oversPct}% overs)` : ""}`,
      ),
  ];
  const jobNotes = [
    `Partition: ${g.cell.name}`,
    `Size ${inText(g.L)} × ${inText(g.W)} × ${inText(g.H)} in (L × W × H)`,
    ...layTxt,
    g.cell.pad
      ? ""
      : `${g.long} long + ${g.short} short pieces · rule inches: large ${inText(g.ruleLarge)}", small ${inText(g.ruleSmall)}"`,
    `Material: ${material}${I.costFromSheets ? " (costed from the ordered sheets)" : ""}`,
    `Quantity: ${intText(qty)} ${g.cell.pad ? "pads" : "partitions"}`,
    ...orderTxt,
  ].filter(Boolean);
  const first = g.parts[0];
  const firstLine = C.lines[0];
  const desc = partitionDescribe(I, ctx);
  const board = I.material === "board" ? clone(I.board) : null;
  // Long and short pieces have their own size and sheet: each is an item of its own, and the
  // partition a kit of them (docs/quoting.md, "Pieces"), also when it is several of one size,
  // so the job counts every piece. A pad is one piece.
  const pieces: Array<SpecPieceDraft> = g.parts.flatMap((p) => {
    if (p.key === "pad" || !(p.ppu > 0)) return [];
    const line = C.lines.find((l) => l.key === p.key);
    const sheet = sheets.find((s) => s.key === p.key);
    const sheetW = sheet?.sheetW ?? line?.sheetW ?? 0;
    const sheetL = sheet?.sheetL ?? line?.sheetL ?? 0;
    const up = Math.max(1, Math.round(sheet?.up ?? line?.up ?? 1));
    const slots = p.key === "long" ? g.short : g.long;
    return [
      {
        key: p.key,
        label: p.label,
        description: `${p.label} ${inText(p.w)} × ${inText(p.l)}, ${slots} slot${slots === 1 ? "" : "s"}, for ${desc.title}`,
        perUnit: p.ppu,
        blankWidthIn: d3n(p.w),
        blankLengthIn: d3n(p.l),
        numberUp: up,
        ...(sheetW > 0 && sheetL > 0
          ? { orderedSheet: { widthIn: sheetW, lengthIn: sheetL, custom: g.mode !== "stock" } }
          : {}),
        ...(g.mode === "stock" && I.sheet.stockW > 0 && I.sheet.stockL > 0
          ? { stockSheet: { w: I.sheet.stockW, l: I.sheet.stockL } }
          : {}),
        dieCut: on.rotary || on.flatbed,
        board,
        boardLabel: material,
        route: route.filter((_, i) => stepPiece[i] === null || stepPiece[i] === p.key),
        jobNotes: [
          `${p.label} for partition ${g.cell.name}: ${p.ppu} a partition`,
          `Piece ${inText(p.w)} × ${inText(p.l)} in (H × length), ${slots} slot${slots === 1 ? "" : "s"} cut halfway ${p.key === "long" ? "down from the top" : "up from the bottom"}`,
          ...(sheet && sheet.sheetW > 0
            ? [`Sheet ${sizeText(sheet.sheetW, sheet.sheetL)} · ${upText(sheet.up)} · ${material}`]
            : []),
        ],
      },
    ];
  });
  return {
    style: g.cell.pad ? "Pad" : `Partition ${g.cellsAlong} × ${g.cellsAcross}`,
    description: desc.lines[0] ?? desc.title,
    lengthIn: d3n(g.L),
    widthIn: d3n(g.W),
    depthIn: d3n(g.H),
    blankWidthIn: d3n(first ? first.w : 0),
    blankLengthIn: d3n(first ? first.l : 0),
    numberUp: firstLine ? firstLine.up : 1,
    dieCut: on.rotary || on.flatbed,
    printed: false,
    colours: 0,
    board,
    boardLabel: material,
    route,
    sheets,
    ...(rolls.length > 0 ? { rolls } : {}),
    jobNotes,
    ...((pieces.length >= 2 || pieces.some((p) => p.perUnit !== 1)) && !asOne
      ? { kit: { pieces, route: route.filter((_, i) => stepPiece[i] === "unit") } }
      : {}),
    ...(perPallet > 0 ? { palletQty: perPallet } : {}),
    ...(pallet !== null && pallet.facts.bundleQty > 0 ? { bundleQty: pallet.facts.bundleQty } : {}),
    joint: "none",
    closure: "none",
    ...(g.mode === "stock" && I.sheet.stockW > 0 && I.sheet.stockL > 0
      ? { stockSheet: { w: I.sheet.stockW, l: I.sheet.stockL } }
      : {}),
  };
};

// ---------------------------------------------------------------------------------------
// Engine

/** Partitions. Rates key "partition". */
export const partitionEngine: QuoteEngine<PartitionInputs> = {
  id: "partition",
  title: "Partitions",
  sub: "Cells from the box size · 40pt chipboard or SW / DW · sheet layout, die cutting, assembly",
  group: "Partitions & sheets",
  order: 70,
  ratesKey: "partition",
  columnModes: ["qty", "sqft"],
  unit: "partitions",
  defaults: partitionDefaults,
  normalize: partitionNormalize,
  calc: (inputs, ctx) => calcFull(inputs, ctx, false).result,
  describe: partitionDescribe,
  toSpec: partitionToSpec,
  defaultRates: defaultPartitionRates,
  rates: partitionRates,
};

/** For the form: geometry, machines and set-ups behind the live hints. */
export const partitionHints = (inputs: PartitionInputs, ctx: QuotingContext) => {
  const C = prepare(inputs, ctx);
  return {
    rates: C.R,
    geometry: C.g,
    machinesOn: C.on,
    benefits: C.ben,
    doubleWall: C.dw,
    slotterSetups: C.slotN,
    setupTotal: C.setupTotal,
    sheetsPerPartition: C.sheetsPer,
    orderLines: C.lines,
    /** The (first) sheet the board is priced in, short side first; undefined when none is laid out. */
    boardSheet: C.fromSheets ? C.lines[0] && shortSideFirst(C.lines[0]) : boardSheets(C.g)[0]?.size,
    cellSize: C.g.cell.pad ? null : partitionCellSize(inputs, C.g, C.R, ctx),
    layoutText: (p: PartitionPart) => (p.lay && p.lay.up > 0 ? layText(p) : null),
    /** Whole partitions on one sheet: the layout in words, null when none fits. */
    setText: C.g.set !== null && C.g.set.sets > 0 ? partitionSetText(C.g.set) : null,
    pallet: C.pallet,
  };
};
