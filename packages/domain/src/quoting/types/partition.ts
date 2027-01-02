import type { SpecPartition } from "../../PartitionPieces.ts";
import type { BoardSpec } from "../../Quote.ts";
import type { OversWord } from "../../Surprising.ts";
import {
  type BoardResolution,
  CUSTOMER_BOARD_TEXT,
  customBoardPart,
  defaultBoardSpec,
  INSERT_CHARGE_TEXT,
  insertChargeOf,
} from "../board.ts";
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
  round,
  round16,
  type SheetLine,
  sheetOrder,
  unitPriceText,
} from "../common.ts";
import { refreshFigures, setupFiguresPart } from "../copied-rates.ts";
import {
  dieNotSaid,
  isFreeTooling,
  oneTimeAmountText,
  oneTimeCharge,
  toolingStatusIf,
} from "../one-time.ts";
import { mostInRows, overLayout, SHEET_SLACK_IN } from "../over-layout.ts";
import { SHIP_FLAT, suppliedBoardNote } from "../route-notes.ts";
import type {
  Alternative,
  CalcColumn,
  CalcResult,
  CalcRow,
  ColumnsInput,
  NearBreak,
  OneTimeCharge,
  OrderSheet,
  OverLayout,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  RollOrder,
  SpecDraft,
  SpecRouteDraft,
  ToolingStatus,
} from "../types.ts";
import { noCutterRate } from "./boxes/calc.ts";
import { DIE_CUTTER_LABELS } from "./boxes/geometry.ts";
import { boxesRates } from "./boxes/rates.ts";
import { boardFluteNotListed } from "./boxes.ts";
import type { DieProcessInputs } from "./die-processes.ts";
import { type PartitionDieInput, partitionPieceDie, partitionSetDie } from "./partition/dies.ts";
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

export * from "./partition/dies.ts";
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

/** Slotted pieces, or die cut (Trello card 121). */
export type PartitionCutMethod = "slotted" | "diecut";

/** The Jumbo is a box machine: partitions run on these. */
export const PARTITION_DIE_CUTTERS = ["rotary", "flatbed", "handfed"] as const;
export type PartitionDieCutter = (typeof PARTITION_DIE_CUTTERS)[number];

/**
 * How a partition is cut (Trello card 121, Mike, December 2026): slotted or die cut, and the
 * pieces cut together on one sheet or each on its own.
 *
 *   slotted, together    pieces in strips on one sheet (`partition/sets.ts`), no trim
 *   slotted, separately  a sheet for each piece, mostly a stock sheet (`partition/layout.ts`)
 *   die cut, together    one die making whole partitions, trim round it (`partition/dies.ts`)
 *   die cut, separately  a die for each piece, each with its own number out
 *
 * Every partition stays one item with one price; its long and short pieces are tracked
 * underneath. A quote saved before card 121 has no `cutting` and is priced as it was saved
 * (machines ticked by hand, `sheet.layout`, material from the sheet area or ordered sheets)
 * until someone switches it.
 */
export interface PartitionCutting {
  readonly method: PartitionCutMethod;
  /** The pieces of a partition cut from the same sheet (or die); false = each on its own. */
  readonly together: boolean;
  /** Die cut: trim round the die on each side, inches (rates `dieTrim`, 0.5). */
  readonly dieTrim: number;
  /**
   * Die cut, pieces separately: each piece's die (a pad's is `long`). Die cut together uses
   * `sheet.sets` for the partitions a die.
   */
  readonly dies: { readonly long: PartitionDieInput; readonly short: PartitionDieInput };
  /** The short pieces' new die, one-time $ (die cut separately; 0 = an existing die). */
  readonly die2Cost: number;
  readonly die2ToConfirm?: true;
  readonly die2Status?: ToolingStatus;
}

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

/**
 * Narrow empty cells along the outside walls, so what is packed does not touch the box: a short
 * piece more at each end, a long piece more along each side.
 */
export interface PartitionAirCells {
  readonly ends: boolean;
  readonly sides: boolean;
  /** Inches from the box wall to the extra piece. */
  readonly width: number;
}

export interface PartitionInputs extends DieProcessInputs {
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
  /**
   * The customer supplies the material: the price is the labour-only one, the full price less the
   * material. Left out when RL buys it.
   */
  readonly boardSupplied?: true;
  /** Left out for none. */
  readonly airCells?: PartitionAirCells;
  readonly sheeter: boolean;
  readonly guillotine: boolean;
  readonly slotter: boolean;
  /** Corrugated only; chipboard is always die cut. */
  readonly diecut: boolean;
  readonly dcMachine: PartitionDieCutter;
  readonly strip: boolean;
  /** 1 easy, 2 medium, 3 hard. */
  readonly stripDiff: number;
  /** A new cutting die, one-time $ (0 = no charge: an existing die). */
  readonly dieCost: number;
  /** The new die's cost is still to be confirmed. */
  readonly dieToConfirm?: true;
  readonly dieStatus?: ToolingStatus;
  /** The die's number, new or existing; left out when none is given. */
  readonly dieRef?: string;
  /** Unticked = shipped knocked down. */
  readonly assembly: boolean;
  /** The customer's copy also gives the price the other way: unassembled, or assembled. */
  readonly bothWays?: true;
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
  /**
   * How it is cut (Trello card 121). Left out on a quote saved before it, which keeps its
   * prices: machines as ticked, `sheet.layout`, and `costFromSheets`.
   */
  readonly cutting?: PartitionCutting;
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
  /** Cells for what is packed, not counting air cells. */
  readonly cellsAlong: number;
  readonly cellsAcross: number;
  readonly air: PartitionAirCells | null;
}

/** ", air cells 0.5\" at the ends and sides"; blank for none. */
const airText = (g: PartitionGeometry): string =>
  g.air
    ? `, air cells ${inText(g.air.width)}" at the ${[
        ...(g.air.ends ? ["ends"] : []),
        ...(g.air.sides ? ["sides"] : []),
      ].join(" and ")}`
    : "";

/** Inches to four places: a size from millimetres or a cell falls between sixteenths. */
const inText = (v: number) => String(r4(num(v)));
/** An inch size worked out from millimetres, as a person reads it: the mm are the exact ones. */
const nearInches = (v: number) => String(Math.round(num(v) * 100) / 100);
const div = (a: number, b: number) => (b && Number.isFinite(b) ? a / b : 0);
const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (v: number) => `${v < 0 ? "-" : ""}$${money2Format.format(Math.abs(v))}`;

/** Chipboard is cut off the roll; corrugated from stock or custom sheets. */
const sheetModeOf = (I: PartitionInputs): PartitionGeometry["mode"] => {
  if (I.sheet.mode !== "stock" && I.sheet.mode !== "custom") return "manual";
  return I.material !== "board" ? "roll" : I.sheet.mode;
};

const cellCountOf = (I: PartitionInputs, R: PartitionRates): PartitionCell => {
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

/** The quote's air cells, unless it is a pad or has none ticked. */
const airCellsOf = (I: PartitionInputs, cell: PartitionCell): PartitionAirCells | null =>
  !cell.pad && I.airCells && (I.airCells.ends || I.airCells.sides) ? I.airCells : null;

/** The pieces a partition takes: two more a way with air cells, assembled in proportion. */
const cellOf = (I: PartitionInputs, R: PartitionRates): PartitionCell => {
  const cell = cellCountOf(I, R);
  const air = airCellsOf(I, cell);
  if (!air) return cell;
  const long = num(cell.long) + (air.sides ? 2 : 0);
  const short = num(cell.short) + (air.ends ? 2 : 0);
  const more = div(long + short, num(cell.long) + num(cell.short)) || 1;
  return { ...cell, long, short, manual: num(cell.manual) * more };
};

/**
 * Whole partitions on one sheet: the "sets" layout, for a partition (a pad is one piece). Pieces
 * typed by hand keep a sheet line each when the layout is "pieces", one line for the set otherwise.
 */
const setsLayoutOf = (I: PartitionInputs, cell: PartitionCell) =>
  !cell.pad && (I.cutting ? I.cutting.together : I.sheet.layout === "sets");

/** What the box for extra sheets is called: card 121's cutting asks for spoilage. */
const partitionOversWord = (inputs: unknown): OversWord =>
  isRecord(inputs) && inputs.cutting ? "spoilage" : "overs";

/** What a quote's box for extra sheets is called; only a partition's differs. */
export const oversWordOf = (quoteType: string, inputs: unknown): OversWord =>
  quoteType === "partition" ? partitionOversWord(inputs) : "overs";

/** Die cut under card 121's rules (trim round the die, a die a piece when cut separately). */
const cutDie = (I: PartitionInputs) => I.cutting?.method === "diecut";
/** Card 121's die trim, each side, inches; 0 when not die cut that way. */
const dieTrimOf = (I: PartitionInputs) => (cutDie(I) ? Math.max(0, num(I.cutting?.dieTrim)) : 0);
const NO_DIE: PartitionDieInput = { out: 0, w: 0, l: 0 };
const dieInputOf = (I: PartitionInputs, key: PartitionPart["key"]): PartitionDieInput =>
  (key === "short" ? I.cutting?.dies.short : I.cutting?.dies.long) ?? NO_DIE;

/** The quote is laid out (or typed) as whole partitions on one sheet. */
export const partitionUsesSets = (I: PartitionInputs, R: PartitionRates) =>
  setsLayoutOf(I, cellOf(I, R));

/** Inches in a millimetre, from the rates. */
const inchesPerMm = (R: PartitionRates) => numOr(R.metricFactor, 0.03937);

/** Inches as the millimetres the form shows, to a tenth. */
export const partitionMm = (inches: number, R: PartitionRates) => {
  const f = inchesPerMm(R);
  return round(num(inches) / (f > 0 ? f : 0.03937), 1);
};

/**
 * Ticks or unticks "Metric (mm)", carrying the box's sizes over to the unit it goes to. A size
 * that was a whole sixteenth comes back as that sixteenth, and one typed in millimetres comes
 * back as typed, so ticking and unticking changes nothing.
 */
export const partitionWithMetric = (
  I: PartitionInputs,
  metric: boolean,
  R: PartitionRates,
): PartitionInputs => {
  if (metric === I.metric) return I;
  if (metric) {
    return {
      ...I,
      metric,
      mmL: partitionMm(I.L, R),
      mmW: partitionMm(I.W, R),
      mmH: partitionMm(I.H, R),
    };
  }
  const inches = (mm: number) => {
    const exact = num(mm) * inchesPerMm(R);
    const sixteenth = round16(exact);
    return partitionMm(sixteenth, R) === round(num(mm), 1) ? sixteenth : r4(exact);
  };
  return { ...I, metric, L: inches(I.mmL), W: inches(I.mmW), H: inches(I.mmH) };
};

export const partitionGeometry = (I: PartitionInputs, R: PartitionRates): PartitionGeometry => {
  const cell = cellOf(I, R);
  const air = airCellsOf(I, cell);
  const f = inchesPerMm(R);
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
  const die = cutDie(I);
  const trim = dieTrimOf(I);
  const dieSheet =
    mode === "roll"
      ? ({ mode: "roll", widths: rw, maxL } as const)
      : ({ mode: mode === "stock" ? "stock" : "custom", w: SW, l: SL } as const);
  const parts: ReadonlyArray<PartitionPart> = raw.map((p) => ({
    ...p,
    sq: (p.w * p.l) / 144,
    lay:
      mode === "manual" || sets
        ? null
        : die
          ? partitionPieceDie(p.w, p.l, dieInputOf(I, p.key), trim, dieSheet)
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
      : die
        ? partitionSetDie(setPieces, trim, typed, dieSheet)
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
    cellsAlong: cell.pad ? 0 : short + 1 - (air?.ends ? 2 : 0),
    cellsAcross: cell.pad ? 0 : long + 1 - (air?.sides ? 2 : 0),
    air,
  };
};

// ---------------------------------------------------------------------------------------
// Machines

type MachinesOn = Readonly<Record<PartitionMachineKey | "strip", boolean>>;

/** Round 18: chipboard is always die cut. */
const chipDieCut = (I: PartitionInputs) => I.material !== "board";

export const partitionMachinesOn = (I: PartitionInputs): MachinesOn => {
  // Card 121: the cutting method decides the slotter or the die cutter; before it, the ticks
  // (and round 18's chipboard always die cut).
  const dieCut = I.cutting ? I.cutting.method === "diecut" : I.diecut || chipDieCut(I);
  const dc = dieCut ? I.dcMachine : null;
  return {
    sheeter: I.sheeter,
    guillotine: I.guillotine,
    slotter: I.cutting ? I.cutting.method === "slotted" : I.slotter,
    rotary: dc === "rotary",
    flatbed: dc === "flatbed",
    handfed: dc === "handfed",
    strip: dc !== null && I.strip,
  };
};

const isDieCutter = (k: PartitionMachineKey): k is PartitionDieCutter =>
  (PARTITION_DIE_CUTTERS as ReadonlyArray<string>).includes(k);
const dieCuts = (on: MachinesOn) => PARTITION_DIE_CUTTERS.some((k) => on[k]);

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

/**
 * Card 121: dies (and die cutter set-ups) a run takes. Pieces cut separately take a die each,
 * unless they are the same piece (as the slotter's set-ups); together, or a pad, one.
 */
export const partitionDies = (I: PartitionInputs, g: PartitionGeometry) =>
  cutDie(I) && !setsLayoutOf(I, g.cell) && !g.cell.pad
    ? Math.min(partitionSlotterSetups(g), g.parts.filter((p) => p.ppu > 0).length || 1)
    : 1;

/** Older machines first in rl-erp, so its sums stay exact; the order matters for float equality. */
const COST_ORDER: ReadonlyArray<PartitionMachineKey> = [
  "slotter",
  "guillotine",
  "sheeter",
  ...PARTITION_DIE_CUTTERS,
];

// ---------------------------------------------------------------------------------------
// Sheets to order

const plainBoardLabel = (I: PartitionInputs, ctx: QuotingContext) =>
  I.material === "board" ? ctx.board.label(I.board) : I.chipLabel || "Chipboard";

const boardLabelOf = (I: PartitionInputs, ctx: QuotingContext) =>
  `${plainBoardLabel(I, ctx)}${I.boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`;

/** The one sheet line of the "sets" layout. */
export const PARTITION_SET_KEY = "set";

/** The number out typed for the layout of whole partitions, or of one kind of piece; 0 for none. */
const typedOnLayout = (
  I: PartitionInputs,
  g: PartitionGeometry,
  part: PartitionPart | null,
): number =>
  g.mode === "manual"
    ? 0
    : Math.max(
        0,
        Math.round(num(part === null ? I.sheet.sets : cutDie(I) ? dieInputOf(I, part.key).out : 0)),
      );

/** The largest sheets the layout may use: the stock sheet, or the longest off each roll. */
const largestSheets = (
  I: PartitionInputs,
  R: PartitionRates,
  g: PartitionGeometry,
): ReadonlyArray<{ readonly w: number; readonly l: number }> => {
  const maxL = num(I.sheet.maxL) > 0 ? num(I.sheet.maxL) : numOr(R.maxSheetL, 80);
  const sheets =
    g.mode === "roll"
      ? (num(I.sheet.rollW) > 0 ? [num(I.sheet.rollW)] : R.rollWidths).map((w) => ({ w, l: maxL }))
      : [{ w: num(I.sheet.stockW), l: num(I.sheet.stockL) }];
  return sheets.filter((s) => s.w > 0 && s.l > 0);
};

/**
 * The sheet and number of a layout that can't hold the number typed for it: once that number is
 * kept, the sheets to order follow it, on the largest sheet the layout may use.
 */
const keptOnLayout = (
  I: PartitionInputs,
  R: PartitionRates,
  g: PartitionGeometry,
  part: PartitionPart | null,
): { readonly sheetW: number; readonly sheetL: number; readonly up: number } | null => {
  const up = typedOnLayout(I, g, part);
  const [first, ...rest] = largestSheets(I, R, g);
  if (!(up > 0) || first === undefined) return null;
  const sheet = rest.reduce((a, b) => (b.w * b.l > a.w * a.l ? b : a), first);
  return { sheetW: sheet.w, sheetL: sheet.l, up };
};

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
  // Card 121: stock sheets take 5% extra for spoilage; custom sheets and the roll none.
  // Before it, the settings' overs.
  const R = partitionRates(ctx);
  const spoilage = I.cutting
    ? g.mode === "stock"
      ? Math.max(0, numOr(R.stockSpoilagePct, 5))
      : 0
    : Math.max(0, num(ctx.settings.oversPct));
  const oversOf = (x: PartitionOrderLine | undefined) =>
    x !== undefined && x.oversPct !== null && Number.isFinite(x.oversPct)
      ? Math.max(0, x.oversPct)
      : spoilage;
  if (setsLayoutOf(I, g.cell)) {
    const x = I.orderSheets.find((o) => o.key === PARTITION_SET_KEY);
    const auto = x === undefined || x.auto;
    const lay =
      auto && g.set !== null && g.set.sets > 0
        ? { ...g.set, up: g.set.sets }
        : auto
          ? keptOnLayout(I, R, g, null)
          : null;
    // Typed by hand with nothing typed yet: one row of a partition's pieces end to end.
    const rowL = g.long * g.L + g.short * g.W;
    return [
      {
        key: PARTITION_SET_KEY,
        label: "Whole partitions",
        sheetW: lay ? lay.sheetW : auto ? g.H : num(x?.sheetW),
        sheetL: lay ? lay.sheetL : auto ? rowL : num(x?.sheetL),
        up: lay ? lay.up : Math.max(1, Math.round(numOr(x?.up, 1))),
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
    const lay =
      auto && p.lay !== null && p.lay.up > 0 ? p.lay : auto ? keptOnLayout(I, R, g, p) : null;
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

/** The most the pieces' sheet can hold, whatever number was typed; null when it has no size. */
const partitionMost = (
  I: PartitionInputs,
  R: PartitionRates,
  g: PartitionGeometry,
  line: SheetLine,
  part: PartitionPart | null,
  /** The number was typed for the layout, not on the sheet to order. */
  onLayout: boolean,
): number | null => {
  const t = onLayout ? dieTrimOf(I) : 0;
  const sheets = onLayout
    ? largestSheets(I, R, g)
    : line.sheetW > 0 && line.sheetL > 0
      ? [{ w: line.sheetW, l: line.sheetL }]
      : [];
  if (sheets.length === 0) return null;
  const room = sheets.map((s) => ({ w: s.w - 2 * t, l: s.l - 2 * t }));
  if (part) {
    if (!(part.w > 0 && part.l > 0)) return null;
    return Math.max(...room.map((s) => mostInRows({ w: part.w, l: part.l }, s)));
  }
  if (!(g.H > 0 && g.L > 0 && g.W > 0)) return null;
  const pieces = { h: g.H, longL: g.L, longN: g.long, shortL: g.W, shortN: g.short };
  return Math.max(
    ...room.map(
      (s) => partitionSetsOnSheet(pieces, s.w + SHEET_SLACK_IN, s.l + SHEET_SLACK_IN).sets,
    ),
  );
};

/** The numbers a sheet typed above what the pieces' sheet, or their layout, can hold. */
export const partitionOverLayout = (
  I: PartitionInputs,
  ctx: QuotingContext,
): ReadonlyArray<OverLayout> => {
  const R = partitionRates(ctx);
  const g = partitionGeometry(I, R);
  return partitionOrderLines(I, g, ctx).flatMap((line) => {
    if (!(line.piecesPerUnit > 0)) return [];
    const part = line.key === PARTITION_SET_KEY ? null : g.parts.find((p) => p.key === line.key);
    if (part === undefined) return [];
    const byHand = I.orderSheets.some((o) => o.key === line.key && !o.auto);
    const typed = byHand ? line.up : typedOnLayout(I, g, part);
    if (!(typed > 1)) return [];
    const what = part === null ? "whole partitions" : part.label.toLowerCase();
    return overLayout(line.key, what, typed, partitionMost(I, R, g, line, part, !byHand));
  });
};

/** Whether not one comes off a line's sheet, its size typed by hand. */
const noneOnTyped = (
  {
    I,
    R,
    g,
  }: { readonly I: PartitionInputs; readonly R: PartitionRates; readonly g: PartitionGeometry },
  line: SheetLine,
): boolean => {
  if (!I.orderSheets.some((o) => o.key === line.key && !o.auto)) return false;
  const part = line.key === PARTITION_SET_KEY ? null : g.parts.find((p) => p.key === line.key);
  return part !== undefined && partitionMost(I, R, g, line, part, false) === 0;
};

const sizeText = (w: number, l: number) => (w > 0 && l > 0 ? `${inText(w)} × ${inText(l)}` : "—");
const upText = (u: number) =>
  `${Math.abs(u - Math.round(u)) < 1e-9 ? String(Math.round(u)) : String(Math.round(u * 100) / 100)} up`;

/** "4 up on 40 × 54 · 4 rows of 2 long + 3 short · no trim". */
export const partitionSetText = (lay: PartitionSetLayout) =>
  `${lay.sets} up on ${inText(lay.sheetW)} × ${inText(lay.sheetL)}${
    lay.die ? ` (die ${inText(lay.die.w)} × ${inText(lay.die.l)})` : ""
  }${
    lay.roll ? ` from a ${inText(num(lay.rollW))}" roll` : ""
  } · ${partitionStripsText(lay)}, rows ${lay.run === "length" ? "along the Length" : "across the Width"}${
    lay.trimPct > 0.05 ? ` · trim ${lay.trimPct.toFixed(1)}%` : " · no trim"
  }`;

/** "Die cut, a die for each piece, 1\" trim": both sides together, as every die-cut quote says it. */
export const partitionCuttingText = (I: PartitionInputs, g: PartitionGeometry, dies: number) => {
  const c = I.cutting;
  if (!c) return "";
  const trim = c.method === "diecut" ? `, ${inText(2 * num(c.dieTrim))}" trim` : "";
  if (g.cell.pad) return `${c.method === "diecut" ? "Die cut" : "Slotted"}${trim}`;
  if (c.method === "slotted") {
    return c.together
      ? "Slotted, pieces together: strips on one sheet"
      : "Slotted, pieces separately: a sheet for each piece";
  }
  return c.together
    ? `Die cut, pieces together: one die of whole partitions${trim}`
    : `Die cut, pieces separately: ${dies === 2 ? "a die for each piece" : "one die (the pieces are the same)"}${trim}`;
};

const layText = (p: PartitionPart) => {
  const lay = p.lay as PartitionPieceLayout;
  return `${lay.up} up (${lay.cols} × ${lay.rows}) on ${inText(lay.sheetW)} × ${inText(lay.sheetL)}${
    lay.die ? ` (die ${inText(lay.die.w)} × ${inText(lay.die.l)})` : ""
  }${lay.roll ? ` from a ${inText(num(lay.rollW))}" roll` : ""}${
    lay.trimPct > 0.05 ? ` · trim ${lay.trimPct.toFixed(1)}%` : " · no trim"
  }`;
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
    l: div(g.L - g.short * cal - (g.air?.ends ? 2 * g.air.width : 0), g.cellsAlong || 1),
    w: div(g.W - g.long * cal - (g.air?.sides ? 2 * g.air.width : 0), g.cellsAcross || 1),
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
    I.pallet.bundleQty ?? numOr(R.bundleQty, 15),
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
  /** Dies, so die cutter set-ups, a run takes (card 121). */
  readonly dieN: number;
  readonly setupTotal: number;
  readonly perMach: Readonly<Record<PartitionMachineKey, number>>;
  readonly strip: number;
  readonly assembly: number;
  readonly gp: number;
  readonly disc: number;
  readonly usd: number;
  readonly fromSheets: boolean;
  /** Card 121: the board is the whole sheets (or roll) used, with the quote's waste on top. */
  readonly sheetsUsed: boolean;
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
  const dieN = partitionDies(I, g);
  const M = R.machines;
  const setupTotal = COST_ORDER.reduce(
    (a, k) =>
      a +
      (on[k] && M[k]
        ? partitionMachSetup(M[k], ben) * (k === "slotter" ? slotN : isDieCutter(k) ? dieN : 1)
        : 0),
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
    dieN,
    setupTotal,
    perMach,
    strip: on.strip
      ? numOr(R.stripPerPc, 0.05) * Math.max(1, Math.round(numOr(I.stripDiff, 1))) * g.pieces
      : 0,
    assembly: I.assembly ? num(g.cell.manual) : 0,
    gp: Math.min(0.95, Math.max(0, numOr(I.gpPct, R.gpPct) / 100)),
    disc: Math.max(0, Math.min(100, num(I.discountPct))) / 100,
    usd: num(ctx.settings.usdSell) > 0 ? num(ctx.settings.usdSell) : 1.32,
    fromSheets: I.costFromSheets && I.cutting === undefined,
    sheetsUsed: I.cutting !== undefined,
    pallet: partitionPalletOf(I, g, R, ctx),
  };
};

/** Why a chipboard partition has no price (`CalcColumn.unpriced`). */
const CHIP_UNPRICED = "no chipboard price per MSF";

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
  /** Each sheet's book price: the insert charge is once an order, on the whole board. */
  const bought: Array<BoardResolution> = [];
  let firstBp: BoardResolution | null = null;
  let unpriced: string | null = null;
  let material = 0;
  let orderMsf = 0;
  if (C.sheetsUsed && qty > 0) {
    // Card 121: the board is the whole sheets the quantity takes (qty × pieces ÷ number up,
    // rounded up, per sheet line; roll sheets at the roll's full width), and the quote's waste
    // on top: rl-erp's spoilage allowance on partitions. The stock sheets' 5% spoilage is in
    // what is taken from stock, not the price.
    const wf = 1 + g.waste / 100;
    const used = lines.map((l) => {
      const o = sheetOrder(l, qty);
      return { l, sqft: ((o.sheetsNet * l.sheetW * l.sheetL) / 144) * wf };
    });
    const pricedSqft = used.reduce((a, u) => a + u.sqft, 0);
    orderMsf = lines.reduce((a, l) => a + sheetOrder(l, qty).msf, 0);
    const msf = (c.bracket || pricedSqft) / 1000;
    let total = 0;
    let shown = 0;
    let setupOnce = 0;
    used.forEach((u, i) => {
      let perMSF = 0;
      if (I.material === "board") {
        const size = shortSideFirst(u.l);
        const r = boardPrice(I, ctx, size.sheetW > 0 ? { ...I.board, ...size } : I.board, msf);
        if (r.ok) {
          perMSF = r.perMSF;
          setupOnce = Math.max(setupOnce, r.setup);
          if (!r.manual) bought.push(r.bp);
        } else unpriced ??= unpricedWhy(r.bp);
        firstBp ??= r.bp;
        boardWarnings.push(...r.warnings);
      } else {
        perMSF = chipPrice(I, R, c.bracket ? c.bIdx : partitionChipBracketIdx(pricedSqft));
        if (!(perMSF > 0)) unpriced ??= CHIP_UNPRICED;
      }
      if (i === 0) shown = perMSF;
      total += (u.sqft / 1000) * perMSF;
    });
    material = total / qty;
    msfPrice = shown;
    boardSetup = I.material === "board" ? setupOnce : 0;
  } else if (C.fromSheets && qty > 0) {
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
          if (!r.manual) bought.push(r.bp);
        } else unpriced ??= unpricedWhy(r.bp);
        firstBp ??= r.bp;
        boardWarnings.push(...r.warnings);
      } else {
        perMSF = chipPrice(I, R, partitionChipBracketIdx(orderMsf * 1000));
        if (!(perMSF > 0)) unpriced ??= CHIP_UNPRICED;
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
        if (r.ok) {
          boardSetup = Math.max(boardSetup, r.setup);
          if (!r.manual) bought.push(r.bp);
        } else unpriced ??= unpricedWhy(r.bp);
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
      if (!(msfPrice > 0)) unpriced ??= CHIP_UNPRICED;
    }
    material = (msfPrice * g.sqft) / 1000;
  }
  const production = div(numOr(R.productionCharge, 50), qty);
  const setup = div(C.setupTotal, qty);
  const bSetup = div(boardSetup, qty);
  const insert = div(Math.max(0, ...bought.map((bp) => insertChargeOf(bp, material * qty))), qty);
  // rl-erp's order: production + slotter + guillotine + (bobst + assembler) + assembly + set-up + board set-up + sheeter + die cut + strip, then RL One's insert charge.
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
    perMach.handfed +
    C.strip +
    insert;
  const total = prodPer + material;
  const own = I.gpByCol?.[c.key];
  const gp = own === undefined ? C.gp : Math.min(0.95, Math.max(0, num(own) / 100));
  // The customer's own material comes out of the price at cost: labour keeps the whole margin.
  const supplied = I.boardSupplied ? material + bSetup + insert : 0;
  const cost = total - supplied;
  const selling = total / (1 - gp) - supplied;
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
          a +
          num(mc.setupHrs) * (k === "slotter" ? C.slotN : isDieCutter(k) ? C.dieN : 1) +
          div(units, machSpeed(mc, C.dw))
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
    diecutPc: perMach.rotary + perMach.flatbed + perMach.handfed,
    stripPc: C.strip,
    boardSetupPart: bSetup,
    ...(insert > 0 ? { insertCharge: insert } : {}),
    prodPer,
    costPart: cost,
    gpShown: gp * 100,
    selling,
    discountShown: C.disc * 100,
    cadSell: cad,
    orderTotal: cad * qty,
    usdSell: cad / C.usd,
    labourOnly: total / (1 - gp) - material - bSetup - insert,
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
      msf: C.fromSheets || C.sheetsUsed ? orderMsf : sqftTotal / 1000,
      costPerPc: cost,
      pricePerPc: cad,
      total: cad * qty,
      marginPct: marginOf(cad, cost),
      gpPct: gp * 100,
      labourHrs,
      values,
      orderSheets,
      ...(unpriced === null || I.boardSupplied || !(qty > 0) ? {} : { unpriced }),
    },
    bp: firstBp,
    boardWarnings:
      I.boardSupplied && unpriced !== null
        ? [
            "The customer's material has no price here, so the price carries no margin on it: enter one, or leave it as labour at the gross profit.",
          ]
        : boardWarnings,
    anySetupCharge: bSetup !== 0,
  };
};

const columnSpecs = (
  I: PartitionInputs,
  g: PartitionGeometry,
  ctx: QuotingContext,
): ReadonlyArray<ColSpec> => {
  const out: Array<ColSpec> = [];
  if (I.columns.mode === "sqft") {
    if (I.columns.small?.show !== false && I.columns.small !== undefined) {
      out.push({
        key: "small",
        label: `<${intText(num(boxesRates(ctx.savedRates("boxes")).smallSqft))} sq ft`,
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

/** Card 121: pieces die cut separately can be charged a die each. */
const partitionDieCharges = (I: PartitionInputs, dieN: number): ReadonlyArray<OneTimeCharge> => [
  ...oneTimeCharge(
    {
      key: "die",
      label: dieN === 2 ? "Cutting die, long pieces" : "Cutting die",
      kind: "die",
    },
    num(I.dieCost),
    I.dieToConfirm,
    I.dieStatus,
  ),
  ...(dieN === 2
    ? oneTimeCharge(
        { key: "die2", label: "Cutting die, short pieces", kind: "die" },
        num(I.cutting?.die2Cost),
        I.cutting?.die2ToConfirm,
        I.cutting?.die2Status,
      )
    : []),
];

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
  else if (!g.cell.pad && !(g.L > 0 && g.W > 0 && g.H > 0)) {
    warnings.push("Enter the partition's length, width and height: it is priced without one.");
  }
  const specs = columnSpecs(I, g, ctx);
  if (!specs.length) warnings.push("Add at least one price column.");
  // A die the customer is not charged for, and nobody said is on file, is a cost left out.
  const askDie = (cost: number, settled: boolean, piece: string) => {
    if (cost > 0 || settled) return;
    warnings.push(dieNotSaid(piece));
  };
  if (dieCuts(on) && C.g.sqft > 0) {
    const two = C.dieN === 2;
    askDie(
      num(I.dieCost),
      I.dieToConfirm === true || I.dieStatus !== undefined || I.dieRef !== undefined,
      two ? "long pieces' " : "",
    );
    if (two) {
      askDie(
        num(I.cutting?.die2Cost),
        I.cutting?.die2ToConfirm === true ||
          I.cutting?.die2Status !== undefined ||
          I.dieRef !== undefined,
        "short pieces' ",
      );
    }
  }
  const flute =
    I.material === "board" && !g.cell.pad
      ? boardFluteNotListed(I.board, "the cell size", ctx)
      : null;
  if (flute !== null) warnings.push(flute);
  if (dieCuts(on)) {
    const cutter = R.machines[I.dcMachine];
    if (!(partitionMachPerPc(cutter, C.ben, C.dw) > 0)) {
      warnings.push(noCutterRate(I.dcMachine, "Partitions"));
    }
  }
  const typedSets = Math.max(0, Math.round(num(I.sheet.sets)));
  if (g.set !== null && !(g.set.sets > 0)) {
    const where =
      g.mode === "roll"
        ? "off the roll — check the roll width and longest sheet"
        : `on the ${inText(I.sheet.stockW)} × ${inText(I.sheet.stockL)} sheet — enter a larger stock sheet`;
    warnings.push(
      typedSets > 1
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
            : `on the ${inText(I.sheet.stockW)} × ${inText(I.sheet.stockL)} sheet${
                cutDie(I) ? ` less the die trim` : ""
              } — enter a larger stock sheet${cutDie(I) ? " or fewer out on the die" : ""}.`
        }`,
      );
    }
  }
  if (C.fromSheets || (C.sheetsUsed && g.mode === "manual")) {
    for (const l of lines) {
      if (!(l.sheetW * l.sheetL > 0)) warnings.push(`${l.label}: enter the sheet size to order.`);
      else if (l.up <= 1 && noneOnTyped(C, l))
        warnings.push(
          `${l.label}: ${l.key === PARTITION_SET_KEY ? "a whole partition" : "the piece"} doesn’t fit on the ${sizeText(l.sheetW, l.sheetL)} sheet: choose another sheet.`,
        );
      else if (num(l.pieceSqft) * l.up > (l.sheetW * l.sheetL) / 144 + 1e-9) {
        warnings.push(
          `${l.label}: ${l.up} up of a ${(num(l.pieceSqft) * 144).toFixed(1)} sq in piece does not fit on a ${sizeText(l.sheetW, l.sheetL)} sheet — check the number up.`,
        );
      }
    }
  }
  const priced = specs.map((s) => priceColumn(C, s));
  if (
    I.material !== "board" &&
    !I.boardSupplied &&
    priced.some((p) => p.column.unpriced !== undefined)
  ) {
    warnings.push("Enter the chipboard's $/MSF: a quantity is priced without it.");
  }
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
      label: C.fromSheets
        ? "Material cost / MSF (ordered sheets)"
        : C.sheetsUsed
          ? "Material cost / MSF (sheets used)"
          : "Material cost / MSF",
      fmt: "money",
    },
    {
      key: "matPart",
      label: C.fromSheets
        ? "Material / partition — from ordered sheets"
        : C.sheetsUsed
          ? "Material / partition — from the sheets used"
          : "Material cost / partition",
      fmt: "money4",
    },
    { key: "prodCharge", label: "Production costs", fmt: "money4", section: "Production" },
  ];
  if (on.sheeter) rows.push({ key: "sheeterPc", label: "Sheeter", fmt: "money4" });
  if (on.guillotine) rows.push({ key: "guillotinePc", label: "Guillotine", fmt: "money4" });
  if (on.slotter) rows.push({ key: "slotterPc", label: "Slotter", fmt: "money4" });
  if (dieCuts(on)) {
    rows.push({
      key: "diecutPc",
      label: `${DIE_CUTTER_LABELS[I.dcMachine]} die cutter`,
      fmt: "money4",
    });
  }
  if (on.strip) rows.push({ key: "stripPc", label: "Stripping", fmt: "money4" });
  if (I.assembly) rows.push({ key: "assemblyPc", label: "Assembly", fmt: "money4" });
  rows.push({ key: "setupPart", label: "Set-up charge", fmt: "money4" });
  if (anySetupCharge) {
    rows.push({ key: "boardSetupPart", label: "Board supplier set-up", fmt: "money4" });
  }
  if (priced.some((p) => p.column.values.insertCharge)) {
    rows.push({ key: "insertCharge", label: INSERT_CHARGE_TEXT, fmt: "money4" });
  }
  rows.push(
    { key: "prodPer", label: "Production cost / partition", fmt: "money4" },
    { key: "costPart", label: "Total cost / partition", fmt: "money4", strong: true },
    { key: "gpShown", label: "Gross profit", fmt: "pct", section: "Price" },
    {
      key: "selling",
      label: I.boardSupplied
        ? "Selling price, labour only (full price less material)"
        : "Selling price",
      fmt: "money4",
    },
  );
  if (C.disc > 0) rows.push({ key: "discountShown", label: "Less discount", fmt: "pct" });
  rows.push(
    { key: "cadSell", label: "CAD selling price / partition", fmt: "money4", strong: true },
    { key: "orderTotal", label: "Order total", fmt: "money", strong: true },
    { key: "usdSell", label: `US$ selling price (÷ ${C.usd})`, fmt: "money4" },
    ...(I.boardSupplied
      ? []
      : [{ key: "labourOnly", label: "Labour-only sell", fmt: "money4" as const }]),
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
    ...(I.cutting
      ? [{ label: "Cut", value: partitionCuttingText(I, g, C.dieN) }]
      : [{ label: "Cut", value: "as ticked (quoted before slotted or die cut layouts)" }]),
    {
      label: "Partition",
      value:
        g.cell.name +
        (g.cell.pad
          ? ""
          : ` — ${g.cellsAlong} × ${g.cellsAcross} cells${airText(g)}, ${g.long} long + ${g.short} short pieces`),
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
        : C.sheetsUsed
          ? `whole sheets used${g.mode === "roll" ? " (roll footage at the roll's width)" : ""} + ${g.waste}% waste`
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
  if (dieCuts(on)) {
    const charges = partitionDieCharges(I, C.dieN);
    for (const [key, label] of C.dieN === 2
      ? [
          ["die", "Cutting die — long pieces"],
          ["die2", "Cutting die — short pieces"],
        ]
      : [["die", "Cutting die"]]) {
      const charge = charges.find((c) => c.key === key);
      summary.push({
        label: label ?? "",
        value: `${key === "die" && I.dieRef ? `die ${I.dieRef}: ` : ""}${
          charge
            ? oneTimeAmountText(charge)
            : key === "die" && I.dieRef
              ? "no charge"
              : "enter the die cost (or 0 for an existing die)"
        }`,
      });
    }
  }
  if (!I.assembly) summary.push({ label: "Assembly", value: "shipped knocked down (unassembled)" });
  for (const l of lines) {
    summary.push({
      label: `Order — ${l.label}`,
      value: `${sizeText(l.sheetW, l.sheetL)} · ${upText(l.up)}${
        l.key === PARTITION_SET_KEY ? " (whole partitions)" : ""
      }${
        l.piecesPerUnit !== 1 ? ` · ${l.piecesPerUnit} per partition` : ""
      }${l.oversPct > 0 ? ` · +${l.oversPct}% ${partitionOversWord(I)}` : ""}`,
    });
  }
  if (!g.cell.pad) {
    summary.push(
      { label: "Rule inches — large piece", value: `${inText(g.ruleLarge)}"` },
      { label: "Rule inches — small piece", value: `${inText(g.ruleSmall)}"` },
    );
  }
  if (dieCuts(on) && C.dieN === 2) {
    summary.push({ label: "Die cutter set-ups", value: "2 — a die for each piece" });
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

  const oneTime = dieCuts(on) ? partitionDieCharges(I, C.dieN) : [];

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
      note: `${intText(c.qty)} partitions is close to the ${who} ${tier} break. ${intText(qty)} (+${intText(qty - c.qty)}) reach it: ${unitPriceText(at.pricePerPc)} each vs ${unitPriceText(c.pricePerPc)}.`,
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

const chipKey = (i: number) => `chip${i}`;
const chipFigures = (prices: ReadonlyArray<number>) =>
  Object.fromEntries(prices.map((p, i) => [chipKey(i), num(p)]));

/**
 * The chipboard's $/MSF at today's Setup prices (`copied-rates.ts`). A quote with no record of
 * them, on a stock of another name, keeps its own: the prices are that stock's.
 */
const partitionAtTodaysRates = (I: PartitionInputs, ctx: QuotingContext): PartitionInputs => {
  const { chip } = partitionRates(ctx);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!I.setupFigures && !same(chipGradeOf(I, partitionRates(ctx)), chip.label)) return I;
  const { values, setupFigures } = refreshFigures(
    Object.fromEntries(
      I.chipPrices.map((onQuote, i) => [chipKey(i), { onQuote, today: chip.prices[i] }]),
    ),
    I.setupFigures,
  );
  return {
    ...I,
    chipPrices: I.chipPrices.map((was, i) => values[chipKey(i)] ?? was),
    setupFigures,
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
    setupFigures: chipFigures(R.chip.prices),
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
    // Card 121: new quotes say how they are cut. Chipboard is die cut, as before.
    cutting: defaultCutting("diecut", R),
  };
};

/** A new quote's cutting: pieces together, the rates' die trim, dies worked out. */
export const defaultCutting = (
  method: PartitionCutMethod,
  R: PartitionRates,
): PartitionCutting => ({
  method,
  together: true,
  dieTrim: Math.max(0, numOr(R.dieTrim, 0.5)),
  dies: { long: { ...NO_DIE }, short: { ...NO_DIE } },
  die2Cost: 0,
});

const normalizeDie = (raw: unknown): PartitionDieInput => {
  const d = isRecord(raw) ? raw : {};
  return {
    out: Math.max(0, Math.round(numIn(d.out, 0))),
    w: Math.max(0, numIn(d.w, 0)),
    l: Math.max(0, numIn(d.l, 0)),
  };
};

/** A stored cutting, or none for a quote saved before card 121 (it keeps its prices). */
const normalizeCutting = (raw: unknown, R: PartitionRates): PartitionCutting | undefined => {
  if (!isRecord(raw)) return undefined;
  const d = defaultCutting(raw.method === "slotted" ? "slotted" : "diecut", R);
  const dies = isRecord(raw.dies) ? raw.dies : {};
  const { status: die2Status } = toolingStatusIf(raw.die2Status);
  return {
    method: d.method,
    together: bool(raw.together, d.together),
    dieTrim: Math.max(0, numIn(raw.dieTrim, d.dieTrim)),
    dies: { long: normalizeDie(dies.long), short: normalizeDie(dies.short) },
    die2Cost: Math.max(0, numIn(raw.die2Cost, 0)),
    ...(raw.die2ToConfirm === true ? { die2ToConfirm: true as const } : {}),
    ...(die2Status ? { die2Status } : {}),
  };
};

/**
 * Switches a quote to card 121's cutting: slotted or die cut as its machines were ticked, its
 * pieces together or not as it was laid out. Its price can change (whole sheets, spoilage, die
 * trim); that is what switching is for.
 */
export const partitionWithCutting = (I: PartitionInputs, ctx: QuotingContext): PartitionInputs => {
  if (I.cutting) return I;
  const on = partitionMachinesOn(I);
  return {
    ...I,
    costFromSheets: false,
    cutting: {
      ...defaultCutting(dieCuts(on) ? "diecut" : "slotted", partitionRates(ctx)),
      together: I.sheet.layout === "sets",
    },
  };
};

const partitionNormalize = (raw: unknown, ctx: QuotingContext): PartitionInputs => {
  const d = partitionDefaults(ctx);
  if (!isRecord(raw)) return d;
  const custom = isRecord(raw.custom) ? raw.custom : {};
  const sheet = isRecord(raw.sheet) ? raw.sheet : {};
  const pallet = isRecord(raw.pallet) ? raw.pallet : {};
  const { status: dieStatus } = toolingStatusIf(raw.dieStatus);
  const air = isRecord(raw.airCells) ? raw.airCells : null;
  const airCells: PartitionAirCells | null =
    air && (air.ends === true || air.sides === true)
      ? {
          ends: air.ends === true,
          sides: air.sides === true,
          width: Math.max(0, numIn(air.width, partitionRates(ctx).airCell)),
        }
      : null;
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
    ...(raw.boardSupplied === true ? { boardSupplied: true as const } : {}),
    ...(airCells ? { airCells } : {}),
    sheeter: bool(raw.sheeter, d.sheeter),
    guillotine: bool(raw.guillotine, d.guillotine),
    slotter: bool(raw.slotter, d.slotter),
    diecut: bool(raw.diecut, d.diecut),
    dcMachine: PARTITION_DIE_CUTTERS.find((m) => m === raw.dcMachine) ?? "rotary",
    strip: bool(raw.strip, d.strip),
    stripDiff: Math.max(1, Math.min(3, Math.round(numIn(raw.stripDiff, d.stripDiff)))),
    dieCost: Math.max(0, numIn(raw.dieCost, d.dieCost)),
    ...(raw.dieToConfirm === true ? { dieToConfirm: true as const } : {}),
    ...(dieStatus ? { dieStatus } : {}),
    ...(str(raw.dieRef, "").trim() ? { dieRef: str(raw.dieRef, "").trim() } : {}),
    assembly: bool(raw.assembly, d.assembly),
    ...(raw.bothWays === true ? { bothWays: true as const } : {}),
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
    ...setupFiguresPart(raw),
    discountPct: numIn(raw.discountPct, d.discountPct),
    costFromSheets: bool(raw.costFromSheets, d.costFromSheets),
    orderSheets,
    ...(() => {
      const cutting = normalizeCutting(raw.cutting, partitionRates(ctx));
      return cutting ? { cutting } : {};
    })(),
  };
};

// ---------------------------------------------------------------------------------------
// Describe and spec

/** The size as the customer gave it in millimetres; null on a partition quoted in inches. */
const partitionMmText = (I: PartitionInputs) =>
  I.metric ? `${[I.mmL, I.mmW, I.mmH].map(num).join(" × ")} mm` : null;

const partitionDescribe = (I: PartitionInputs, ctx: QuotingContext): QuoteDescription => {
  const R = partitionRates(ctx);
  const g = partitionGeometry(I, R);
  const material = `${plainBoardLabel(I, ctx)}${I.boardSupplied ? ", supplied by you" : ""}`;
  // A size given in millimetres is the customer's own, with the inches it makes beside it.
  const mm = partitionMmText(I);
  const size = mm
    ? `${mm} (${[g.L, g.W, g.H].map(nearInches).join(" × ")} in)`
    : `${[g.L, g.W, g.H].map(inText).join(" × ")} in`;
  return {
    title: g.cell.pad
      ? `Pad ${I.metric ? `${num(I.mmL)} × ${num(I.mmW)} mm` : `${inText(g.L)} × ${inText(g.W)}`}`
      : `${g.cell.name} partition ${mm ?? [g.L, g.W, g.H].map(inText).join(" × ")}`,
    dims: { length: d3n(g.L), width: d3n(g.W), depth: d3n(g.H) },
    dimsAre: "ID",
    lines: [
      `${g.cell.name}${g.cell.pad ? "" : ` partition (${g.cellsAlong} × ${g.cellsAcross} cells${airText(g)})`}, ${size}`,
      material,
      I.assembly ? "Assembled" : "Shipped knocked down (unassembled)",
    ],
    boardLabel: material,
    colours: 0,
  };
};
const d3n = (v: number) => Math.round(v * 1000) / 1000;

/** The chipboard a partition is made of, as the quote names it. */
const chipGradeOf = (I: PartitionInputs, R: PartitionRates) =>
  I.chipLabel || R.chip.label || "40pt chipboard";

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
  const grade = chipGradeOf(I, R);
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
  // A partition is one item with one price, its pieces tracked underneath (Trello card 121),
  // never a kit of pieces. Its job counts partitions, so every step's speed is partitions an
  // hour: the machine's pieces, sheets or partitions an hour over what one partition takes.
  const lineOf = (key: string) => C.lines.find((l) => l.key === key);
  const sheetsOfPiece = (key: "long" | "short") => {
    const l = lineOf(key) ?? lineOf(PARTITION_SET_KEY);
    return l ? div(num(l.piecesPerUnit), Math.max(1, numOr(l.up, 1))) : 0;
  };
  const perPartition = (mc: PartitionMachine, piece: "long" | "short" | null) =>
    mc.basis === "partition"
      ? 1
      : mc.basis === "sheet"
        ? piece === null
          ? C.sheetsPer
          : setsLayoutOf(I, g.cell)
            ? C.sheetsPer
            : sheetsOfPiece(piece)
        : piece === null
          ? g.pieces
          : piece === "long"
            ? g.long
            : g.short;
  const route: Array<SpecRouteDraft> = [];
  const op = (
    key: string,
    mc: PartitionMachine,
    label: string,
    piece: "long" | "short" | null,
    setupMinutes = Math.round(num(mc.setupHrs) * 60),
  ) => {
    route.push({
      machineKey: key,
      label,
      setupMinutes,
      runPerHour: Math.round(div(machSpeed(mc, dw), Math.max(1e-9, perPartition(mc, piece)))),
      basis: "pieces",
      operators: 1,
      machineCode: mc.machineCode ?? null,
    });
  };
  const eachPiece = [
    ["long", g.long, g.L],
    ["short", g.short, g.W],
  ] as const;
  for (const k of ["sheeter", "guillotine", "slotter", ...PARTITION_DIE_CUTTERS] as const) {
    const mc = M[k];
    if (!on[k] || !mc) continue;
    const dieCutter = isDieCutter(k);
    if ((k === "slotter" && C.slotN === 2) || (dieCutter && C.dieN === 2)) {
      // Round 20: a slotter set-up (and operation) per piece size; card 121: a die per piece.
      for (const [nm, n, len] of eachPiece) {
        if (!(n > 0)) continue;
        const up = lineOf(nm)?.up;
        op(
          k,
          mc,
          `${mc.label} — ${nm} pieces ${inText(g.H)} × ${inText(len)}, ${n}/partition${
            dieCutter && up ? `, ${up} out` : ""
          }`,
          nm,
        );
      }
    } else {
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
        null,
      );
    }
    if (dieCutter && on.strip) {
      route.push({
        machineKey: "strip",
        label: `Hand strip waste (difficulty ${Math.max(1, Math.round(numOr(I.stripDiff, 1)))})`,
        setupMinutes: 0,
        runPerHour: Math.round(div(STRIP_SHEETS_PER_HOUR, Math.max(1e-9, C.sheetsPer))),
        basis: "pieces",
        operators: 1,
        machineCode: R.stripMachineCode ?? null,
      });
    }
  }
  if (I.assembly && num(g.cell.manual) > 0) {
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
  const dieTxt = (die: { readonly w: number; readonly l: number } | undefined) =>
    die ? `, die ${inText(die.w)} × ${inText(die.l)}` : "";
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
              return `Cut ${p.label.toLowerCase()} ${inText(p.w)} × ${inText(p.l)}: ${lay.up} up (${lay.cols} × ${lay.rows}) from ${inText(lay.sheetW)} × ${inText(lay.sheetL)}${dieTxt(lay.die)}${
                g.mode === "roll"
                  ? ` sheeted from a ${inText(num(lay.rollW))}" roll, trim ${lay.trimPct.toFixed(1)}%`
                  : g.mode === "custom"
                    ? lay.die
                      ? " custom sheet"
                      : " custom sheet, no trim"
                    : ` stock sheet, trim ${lay.trimPct.toFixed(1)}%`
              }`;
            });
  if (I.cutting) layTxt.unshift(partitionCuttingText(I, g, C.dieN));
  if (!I.assembly) layTxt.push(SHIP_FLAT);
  const pallet = C.pallet;
  const perPallet = Math.round(pallet?.facts.perPallet ?? 0);
  if (pallet !== null && perPallet > 0) layTxt.push(`Pallet: ${partitionPalletText(pallet)}`);
  if (dieCuts(on) && C.dieN === 2) {
    const dieNote = (
      what: string,
      cost: number,
      toConfirm: boolean | undefined,
      status: ToolingStatus | undefined,
    ) =>
      isFreeTooling(status)
        ? `Die for the ${what}: ${status === "customer" ? "the customer's" : "on file"}`
        : toConfirm
          ? `Die for the ${what}: new die needed`
          : cost > 0
            ? `Die for the ${what}: new die needed (quoted ${money(cost)})`
            : null;
    for (const n of [
      dieNote("long pieces", num(I.dieCost), I.dieToConfirm, I.dieStatus),
      dieNote(
        "short pieces",
        num(I.cutting?.die2Cost),
        I.cutting?.die2ToConfirm,
        I.cutting?.die2Status,
      ),
    ]) {
      if (n) layTxt.push(n);
    }
  } else if (dieCuts(on) && isFreeTooling(I.dieStatus)) {
    layTxt.push(`Die: ${I.dieStatus === "customer" ? "the customer's" : "on file"}`);
  } else if (dieCuts(on) && I.dieToConfirm) {
    layTxt.push("Die: new die needed");
  } else if (dieCuts(on) && num(I.dieCost) > 0) {
    layTxt.push(`Die: new die needed (quoted ${money(num(I.dieCost))})`);
  }
  // The number names the die, whether it is one RL has or the new one this quote charges for.
  const dieRef = dieCuts(on) ? I.dieRef : undefined;
  if (dieRef) layTxt.push(`Die: ${dieRef}`);
  // Round 22: chipboard sheets come off rolls, ordered by width and weight.
  const rolls = I.boardSupplied ? [] : partitionRollOrders(I, g, R, sheets);
  const orderTxt = [
    ...rolls.map(rollOrderText),
    ...sheets
      .filter((s) => s.sheetW > 0 && !rolls.some((r) => r.key === s.key))
      .map(
        (s) =>
          `Order${s.key === PARTITION_SET_KEY ? "" : ` ${s.label}`}: Sheet ${sizeText(s.sheetW, s.sheetL)} · ${s.boardLabel} · ${upText(s.up)}: ${intText(s.sheets)} sheets${s.oversPct > 0 ? ` (${intText(s.sheetsNet)} + ${s.oversPct}% ${partitionOversWord(I)})` : ""}`,
      ),
  ];
  const jobNotes = [
    `Partition: ${g.cell.name}${airText(g)}`,
    `Size ${inText(g.L)} × ${inText(g.W)} × ${inText(g.H)} in (L × W × H)`,
    ...layTxt,
    g.cell.pad
      ? ""
      : `${g.long} long + ${g.short} short pieces · rule inches: large ${inText(g.ruleLarge)}", small ${inText(g.ruleSmall)}"`,
    `Material: ${material}${I.costFromSheets && !I.cutting ? " (costed from the ordered sheets)" : ""}`,
    `Quantity: ${intText(qty)} ${g.cell.pad ? "pads" : "partitions"}`,
    ...orderTxt,
  ].filter(Boolean);
  const desc = partitionDescribe(I, ctx);
  const mm = partitionMmText(I);
  const floorNotes = [
    ...(mm ? [`Size as the customer gave it: ${mm}`] : []),
    ...(I.boardSupplied ? [suppliedBoardNote(plainBoardLabel(I, ctx))] : []),
    ...(I.assembly || g.cell.pad ? [] : [SHIP_FLAT]),
  ];
  const board = I.material === "board" && !I.boardSupplied ? clone(I.board) : null;
  const together = setsLayoutOf(I, g.cell);
  const stock = g.mode === "stock";
  // The sheet each blank is cut from: the layout's (or the one typed), as ordered.
  const sheetFor = (key: string) => {
    const s = sheets.find((x) => x.key === key);
    const l = lineOf(key);
    const w = s?.sheetW ?? l?.sheetW ?? 0;
    const len = s?.sheetL ?? l?.sheetL ?? 0;
    return {
      up: Math.max(1, Math.round(s?.up ?? l?.up ?? 1)),
      ...(w > 0 && len > 0 ? { orderedSheet: { widthIn: w, lengthIn: len, custom: !stock } } : {}),
    };
  };
  const made = g.parts.filter((p) => p.ppu > 0);
  const first = made[0] ?? g.parts[0];
  const shortPart = made.find((p) => p.key === "short");
  // Pieces cut separately: the long pieces (or the pad) are the item's blank, the short pieces
  // its second, each on its own sheet. Together: one sheet of whole partitions.
  const firstSheet = together ? sheetFor(PARTITION_SET_KEY) : sheetFor(first?.key ?? "long");
  const secondPart = !together && first?.key === "long" ? shortPart : undefined;
  const secondSheet = secondPart ? sheetFor("short") : null;
  const slotsOf = (key: PartitionPart["key"]) =>
    key === "long" ? g.short : key === "short" ? g.long : 0;
  const partition: SpecPartition = {
    cells: `${g.cell.name}${airText(g)}`,
    method: dieCuts(on) ? "diecut" : "slotted",
    together,
    dieTrimIn: dieTrimOf(I),
    pieces: made.map((p) => ({
      key: p.key,
      label: p.label,
      perUnit: p.ppu,
      heightIn: d3n(p.w),
      lengthIn: d3n(p.l),
      slots: slotsOf(p.key),
    })),
    sheets: C.lines
      .filter((l) => l.sheetW > 0 && l.sheetL > 0 && l.piecesPerUnit > 0)
      .map((l) => {
        const lay =
          l.key === PARTITION_SET_KEY ? g.set : (g.parts.find((p) => p.key === l.key)?.lay ?? null);
        const auto = lay !== null && lay.sheetW === l.sheetW && lay.sheetL === l.sheetL;
        return {
          key: l.key,
          label: l.label,
          widthIn: d3n(l.sheetW),
          lengthIn: d3n(l.sheetL),
          up: l.up,
          stock,
          rollWidthIn: g.mode === "roll" && lay?.roll ? num(lay.rollW) : null,
          dieWidthIn: auto && lay?.die ? lay.die.w : null,
          dieLengthIn: auto && lay?.die ? lay.die.l : null,
        };
      }),
  };
  return {
    style: g.cell.pad ? "Pad" : `Partition ${g.cellsAlong} × ${g.cellsAcross}`,
    description: desc.lines[0] ?? desc.title,
    lengthIn: d3n(g.L),
    widthIn: d3n(g.W),
    depthIn: d3n(g.H),
    blankWidthIn: d3n(first ? first.w : 0),
    blankLengthIn: d3n(first ? first.l : 0),
    numberUp: firstSheet.up,
    ...(firstSheet.orderedSheet ? { orderedSheet: firstSheet.orderedSheet } : {}),
    dieCut: dieCuts(on),
    ...(dieRef ? { dieRef } : {}),
    printed: false,
    colours: 0,
    board,
    ...(I.material === "board" && I.boardSupplied ? { suppliedBoard: clone(I.board) } : {}),
    boardLabel: material,
    // Chipboard is always sheeted off a roll.
    ...(I.material !== "board" && !I.boardSupplied ? { rollGrade: chipGradeOf(I, R) } : {}),
    route,
    sheets,
    ...(rolls.length > 0 ? { rolls } : {}),
    jobNotes,
    ...(floorNotes.length > 0 ? { floorNotes } : {}),
    // Separately: the item's blank is one of the long pieces, and a partition takes that many.
    ...(!together && first && !g.cell.pad ? { piecesPerUnit: first.ppu } : {}),
    ...(secondPart && secondSheet
      ? {
          second: {
            blankWidthIn: d3n(secondPart.w),
            blankLengthIn: d3n(secondPart.l),
            numberUp: secondSheet.up,
            ...(secondSheet.orderedSheet ? { orderedSheet: secondSheet.orderedSheet } : {}),
            piecesPerUnit: secondPart.ppu,
          },
        }
      : {}),
    ...(g.cell.pad ? {} : { partition }),
    ...(perPallet > 0 ? { palletQty: perPallet } : {}),
    ...(pallet !== null && pallet.facts.bundleQty > 0 ? { bundleQty: pallet.facts.bundleQty } : {}),
    joint: "none",
    closure: "none",
    ...(stock && I.sheet.stockW > 0 && I.sheet.stockL > 0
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
  atTodaysRates: partitionAtTodaysRates,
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
    /** Dies (and die cutter set-ups) the run takes (card 121). */
    dies: C.dieN,
    /** How it is cut, in words; "" for a quote from before card 121. */
    cuttingText: partitionCuttingText(inputs, C.g, C.dieN),
    setupTotal: C.setupTotal,
    sheetsPerPartition: C.sheetsPer,
    orderLines: C.lines,
    /** The (first) sheet the board is priced in, short side first; undefined when none is laid out. */
    boardSheet:
      C.fromSheets || C.sheetsUsed
        ? C.lines[0] && shortSideFirst(C.lines[0])
        : boardSheets(C.g)[0]?.size,
    cellSize: C.g.cell.pad ? null : partitionCellSize(inputs, C.g, C.R, ctx),
    layoutText: (p: PartitionPart) => (p.lay && p.lay.up > 0 ? layText(p) : null),
    /** Whole partitions on one sheet: the layout in words, null when none fits. */
    setText: C.g.set !== null && C.g.set.sets > 0 ? partitionSetText(C.g.set) : null,
    pallet: C.pallet,
  };
};

/** What a partition shipped the other way from the quote's own is called. */
export const otherAssemblyLabel = (inputs: Pick<PartitionInputs, "assembly">): string =>
  inputs.assembly ? "Shipped unassembled" : "Assembled";

/**
 * `engine` with the price the other way beside the quote's own, assembled or not
 * (`bothWays`): the same quote priced twice.
 */
export const withOtherAssembly = (
  engine: QuoteEngine<PartitionInputs>,
): QuoteEngine<PartitionInputs> => ({
  ...engine,
  otherWay: (inputs) => ({ ...inputs, assembly: !inputs.assembly }),
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const { cell } = partitionGeometry(inputs, partitionRates(ctx));
    if (!inputs.bothWays || cell.pad) return result;
    const other = engine.calc({ ...inputs, assembly: !inputs.assembly }, ctx);
    const label = otherAssemblyLabel(inputs);
    const priceOf = (col: CalcColumn) =>
      other.columns.find((c) => c.key === col.key)?.pricePerPc ?? col.pricePerPc;
    const at = result.rows.findIndex((r) => r.key === "orderTotal");
    return {
      ...result,
      columns: result.columns.map((c) => ({
        ...c,
        values: { ...c.values, otherWay: priceOf(c) },
      })),
      rows: [
        ...result.rows.slice(0, at + 1),
        { key: "otherWay", label: `${label}, each`, fmt: "money4" },
        ...result.rows.slice(at + 1),
      ],
      otherPrice: {
        label,
        ownLabel: otherAssemblyLabel({ assembly: !inputs.assembly }),
        addByQty: Object.fromEntries(
          result.columns.map((c) => [String(c.qty), priceOf(c) - c.pricePerPc]),
        ),
      },
    };
  },
});
