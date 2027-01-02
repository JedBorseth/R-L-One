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
import { money as moneyText, noCutterRate } from "./boxes/calc.ts";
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
  PARTITION_DEFAULT_CELL,
  PARTITION_MACHINE_ORDER,
  type PartitionCell,
  type PartitionMachine,
  type PartitionMachineKey,
  type PartitionRates,
  partitionChipBracketIdx,
  partitionRates,
} from "./partition/rates.ts";
import {
  type PartitionSetLayout,
  partitionSetsCustom,
  partitionSetsOnRoll,
  partitionSetsOnSheet,
  partitionStripsText,
} from "./partition/sets.ts";
import { boolOr, div, flagIf, gpFraction, isRecord, r3, recordOf } from "./shared.ts";

export * from "./partition/dies.ts";
export * from "./partition/layout.ts";
export * from "./partition/pallet.ts";
export * from "./partition/rates.ts";
export * from "./partition/sets.ts";

/**
 * Partitions (rl-erp legacy/js/templates/partition.js, PARTITIONS COSTING in partition.xlsm,
 * rounds 17, 18 and 20 of rl-erp's docs/CONTRACT-10.md).
 *
 *   pieces           long pieces H × L and short pieces H × W from the cell count (a pad is one W × L piece)
 *   layout           whole partitions on one sheet (`partition/sets.ts`), or each piece on its own sheet:
 *                    chipboard: across a roll width (least trim), sheet length = whole pieces ≤ maxSheetL;
 *                    corrugated: on a stock sheet, or a custom no-trim sheet; or sheets typed by hand ('manual')
 *   sq ft / partition = Σ pieces × sheet area ÷ number up × (1 + waste)   (sets: sheet area ÷ sets × (1 + waste);
 *                    manual: piece area × (1 + waste))
 *   material         = $/MSF × sq ft ÷ 1000 (chipboard row by total sq ft, or the price books)
 *   machines         $/pc = (wages × (1 + benefits) + machine $/hr) ÷ speed × (pieces | sheets | 1) per partition
 *   set-up           = Σ ticked machines' set-up ÷ partitions (slotter twice unless square with the same slots)
 *   selling          = cost ÷ (1 − GP); CAD selling = selling × (1 − discount); US$ = CAD ÷ usdSell
 */

/** The Jumbo is a box machine: partitions run on these. */
export const PARTITION_DIE_CUTTERS = ["rotary", "flatbed", "handfed"] as const;
type PartitionDieCutter = (typeof PARTITION_DIE_CUTTERS)[number];

/**
 * How a partition is cut (Trello card 121): slotted or die cut, and the pieces cut together on
 * one sheet or each on its own.
 *
 *   slotted, together    pieces in strips on one sheet (`partition/sets.ts`), no trim
 *   slotted, separately  a sheet for each piece, mostly a stock sheet (`partition/layout.ts`)
 *   die cut, together    one die making whole partitions, trim round it (`partition/dies.ts`)
 *   die cut, separately  a die for each piece, each with its own number out
 *
 * A quote saved before card 121 has no `cutting` and is priced as it was saved (machines ticked
 * by hand, `sheet.layout`, material from the sheet area or ordered sheets) until someone
 * switches it.
 */
export interface PartitionCutting {
  readonly method: "slotted" | "diecut";
  /** The pieces of a partition cut from the same sheet (or die); false = each on its own. */
  readonly together: boolean;
  /** Die cut: trim round the die on each side, inches. */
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

/** A sheet-to-order line as the estimator left it. */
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
interface PartitionAirCells {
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
  /** The customer supplies the material: the price is the full price less the material. */
  readonly boardSupplied?: true;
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
  readonly dieToConfirm?: true;
  readonly dieStatus?: ToolingStatus;
  /** The die's number, new or existing. */
  readonly dieRef?: string;
  /** Unticked = shipped knocked down. */
  readonly assembly: boolean;
  /** The customer's copy also gives the price the other way: unassembled, or assembled. */
  readonly bothWays?: true;
  readonly sheet: {
    /** Chipboard: 'stock' (= off the roll) or 'manual'; corrugated: 'stock', 'custom' or 'manual'. */
    readonly mode: "stock" | "custom" | "manual";
    readonly stockW: number;
    readonly stockL: number;
    /** Chipboard roll width; 0 = least trim of the stock widths. */
    readonly rollW: number;
    /** Longest sheet off the roll. */
    readonly maxL: number;
    /** Without `cutting`: whole partitions on one sheet, or each piece on a sheet of its own. */
    readonly layout: "sets" | "pieces";
    /** Whole partitions a sheet typed by hand ("sets" layout); 0 = the layout's best. */
    readonly sets: number;
  };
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
  /** Without `cutting`: material from the sheets to order (incl. overs), not the area per piece. */
  readonly costFromSheets: boolean;
  readonly orderSheets: ReadonlyArray<PartitionOrderLine>;
  /** Left out on a quote saved before card 121, which keeps its prices. */
  readonly cutting?: PartitionCutting;
}

interface PartitionPart {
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

interface PartitionGeometry {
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
  /** Whole partitions on one sheet; null for a pad, a sheet typed by hand, or each piece on its own. */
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

/** Inches to four places: a size from millimetres or a cell falls between sixteenths. */
const inText = (v: number) => String(r4(num(v)));
/** "40 × 54", inches. */
const byText = (...sizes: ReadonlyArray<number>) => sizes.map(inText).join(" × ");
/** An inch size worked out from millimetres, as a person reads it: the mm are the exact ones. */
const nearInches = (v: number) => String(Math.round(num(v) * 100) / 100);
const money = (v: number) => `${v < 0 ? "-" : ""}${moneyText(Math.abs(v))}`;
/** `v` when it is a number above 0, else `fallback`. */
const aboveZero = (v: unknown, fallback: number) => (num(v) > 0 ? num(v) : fallback);

/** ", air cells 0.5\" at the ends and sides"; blank for none. */
const airText = ({ air }: PartitionGeometry): string =>
  air
    ? `, air cells ${inText(air.width)}" at the ${(["ends", "sides"] as const).filter((k) => air[k]).join(" and ")}`
    : "";

/** Chipboard is cut off the roll; corrugated from stock or custom sheets. */
const sheetModeOf = (I: PartitionInputs): PartitionGeometry["mode"] => {
  if (I.sheet.mode !== "stock" && I.sheet.mode !== "custom") return "manual";
  return I.material !== "board" ? "roll" : I.sheet.mode;
};

const cellCountOf = (I: PartitionInputs, { cells }: PartitionRates): PartitionCell =>
  I.cellType === "custom"
    ? {
        name: "Custom",
        long: num(I.custom.long),
        short: num(I.custom.short),
        manual: num(I.custom.manual),
      }
    : (cells.find((c) => c.name === I.cellType) ?? cells[4] ?? PARTITION_DEFAULT_CELL);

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

/** Whole partitions on one sheet, laid out or typed by hand: one sheet line, not one a piece. */
const setsLayoutOf = (I: PartitionInputs, cell: PartitionCell) =>
  !cell.pad && (I.cutting ? I.cutting.together : I.sheet.layout === "sets");

/** What a quote's box for extra sheets is called: a partition cut card 121's way asks for spoilage. */
export const oversWordOf = (quoteType: string, inputs: unknown): OversWord =>
  quoteType === "partition" && isRecord(inputs) && inputs.cutting ? "spoilage" : "overs";

/** Die cut under card 121's rules (trim round the die, a die a piece when cut separately). */
const cutDie = (I: PartitionInputs) => I.cutting?.method === "diecut";
/** Card 121's die trim, each side, inches; 0 when not die cut that way. */
const dieTrimOf = (I: PartitionInputs) => (cutDie(I) ? Math.max(0, num(I.cutting?.dieTrim)) : 0);
const NO_DIE: PartitionDieInput = { out: 0, w: 0, l: 0 };
const dieInputOf = (I: PartitionInputs, key: PartitionPart["key"]): PartitionDieInput =>
  I.cutting?.dies[key === "short" ? "short" : "long"] ?? NO_DIE;

const wholeNumber = (v: unknown) => Math.max(0, Math.round(num(v)));

const rollWidthsOf = (I: PartitionInputs, R: PartitionRates) =>
  num(I.sheet.rollW) > 0 ? [num(I.sheet.rollW)] : R.rollWidths;
const longestSheetOf = (I: PartitionInputs, R: PartitionRates) =>
  aboveZero(I.sheet.maxL, R.maxSheetL);

/** Inches as the millimetres the form shows, to a tenth. */
export const partitionMm = (inches: number, { metricFactor: f }: PartitionRates) =>
  round(num(inches) / (f > 0 ? f : 0.03937), 1);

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
    const [mmL, mmW, mmH] = [partitionMm(I.L, R), partitionMm(I.W, R), partitionMm(I.H, R)];
    return { ...I, metric, mmL, mmW, mmH };
  }
  const inches = (mm: number) => {
    const exact = num(mm) * R.metricFactor;
    const sixteenth = round16(exact);
    return partitionMm(sixteenth, R) === round(num(mm), 1) ? sixteenth : r4(exact);
  };
  return { ...I, metric, L: inches(I.mmL), W: inches(I.mmW), H: inches(I.mmH) };
};

export const partitionGeometry = (I: PartitionInputs, R: PartitionRates): PartitionGeometry => {
  const cell = cellOf(I, R);
  const air = airCellsOf(I, cell);
  const inches = (own: number, mm: number) => (I.metric ? num(mm) * R.metricFactor : num(own));
  const L = inches(I.L, I.mmL);
  const W = inches(I.W, I.mmW);
  const H = inches(I.H, I.mmH);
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
  const widths = rollWidthsOf(I, R);
  const maxL = longestSheetOf(I, R);
  const sets = setsLayoutOf(I, cell);
  const die = cutDie(I);
  const trim = dieTrimOf(I);
  const dieSheet =
    mode === "roll"
      ? ({ mode, widths, maxL } as const)
      : ({ mode: mode === "stock" ? "stock" : "custom", w: SW, l: SL } as const);
  const layoutOf = (p: (typeof raw)[number]): PartitionPieceLayout | null => {
    if (mode === "manual" || sets) return null;
    if (die) return partitionPieceDie(p.w, p.l, dieInputOf(I, p.key), trim, dieSheet);
    return mode === "roll"
      ? partitionRollLayout(p.w, p.l, widths, maxL)
      : partitionSheetLayout(p.w, p.l, SW, SL, mode);
  };
  const parts = raw.map((p) => ({ ...p, sq: (p.w * p.l) / 144, lay: layoutOf(p) }));
  const setOf = (): PartitionSetLayout | null => {
    if (mode === "manual" || !sets) return null;
    const typed = wholeNumber(I.sheet.sets);
    const pieces = { h: H, longL: L, longN: long, shortL: W, shortN: short };
    if (die) return partitionSetDie(pieces, trim, typed, dieSheet);
    if (mode === "roll") return partitionSetsOnRoll(pieces, widths, maxL, typed);
    return (mode === "stock" ? partitionSetsOnSheet : partitionSetsCustom)(pieces, SW, SL, typed);
  };
  const set = setOf();
  const pieceArea = cell.pad ? L * W : L * H * long + W * H * short;
  const laid =
    set !== null
      ? set.sets > 0
      : mode !== "manual" && parts.every((p) => p.lay !== null && p.lay.up > 0);
  // The sheet area each piece (or set) uses, trim included; the pieces' own when nothing is laid out.
  const area = !laid
    ? pieceArea
    : set !== null
      ? (set.sheetW * set.sheetL) / set.sets
      : parts.reduce(
          (a, { ppu, lay }) => (lay ? a + (ppu * lay.sheetW * lay.sheetL) / lay.up : a),
          0,
        );
  return {
    cell,
    L,
    W,
    H,
    long,
    short,
    sqft: (area * wf) / 144,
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

type MachinesOn = Readonly<Record<PartitionMachineKey | "strip", boolean>>;

export const partitionMachinesOn = (I: PartitionInputs): MachinesOn => {
  // The cutting method decides the slotter or the die cutter; without one, the ticks do, and
  // chipboard is always die cut (round 18).
  const dieCut = I.cutting ? cutDie(I) : I.diecut || I.material !== "board";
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
const wagesPerHr = (mc: PartitionMachine, ben: number) => num(mc.wages) * (mc.noBen ? 1 : 1 + ben);
/** $ per piece / sheet / partition (rl-erp PART Hourly row 20). */
export const partitionMachPerPc = (mc: PartitionMachine, ben: number, dw: boolean) =>
  mc.perPc !== null && Number.isFinite(Number(mc.perPc))
    ? Number(mc.perPc)
    : div(wagesPerHr(mc, ben) + num(mc.machine), machSpeed(mc, dw));
/** Set-up $ per run (PART Hourly rows 16/17). */
export const partitionMachSetup = (mc: PartitionMachine, ben: number) =>
  num(mc.setupHrs) * (mc.setupRate === null ? wagesPerHr(mc, ben) : num(mc.setupRate));

/**
 * Round 20: the slotter is set up once for the long pieces and once for the short ones, unless
 * the partition is square with the same number of slots both ways. Pads have one piece.
 */
const slotterSetups = (g: PartitionGeometry) =>
  !g.cell.pad && !(Math.abs(g.L - g.W) < 1e-6 && g.long === g.short) ? 2 : 1;

/**
 * Card 121: dies (and die cutter set-ups) a run takes. Pieces cut separately take a die each,
 * unless they are the same piece (as the slotter's set-ups); together, or a pad, one.
 */
const diesFor = (I: PartitionInputs, g: PartitionGeometry) =>
  cutDie(I) && !setsLayoutOf(I, g.cell) && !g.cell.pad
    ? Math.min(slotterSetups(g), g.parts.filter((p) => p.ppu > 0).length || 1)
    : 1;

/** rl-erp's order, so its sums stay exact: float equality depends on it. */
const COST_ORDER: ReadonlyArray<PartitionMachineKey> = [
  "slotter",
  "guillotine",
  "sheeter",
  ...PARTITION_DIE_CUTTERS,
];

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
): number => {
  if (g.mode === "manual") return 0;
  if (part === null) return wholeNumber(I.sheet.sets);
  return cutDie(I) ? wholeNumber(dieInputOf(I, part.key).out) : 0;
};

/** The largest sheets the layout may use: the stock sheet, or the longest off each roll. */
const largestSheets = (I: PartitionInputs, R: PartitionRates, g: PartitionGeometry) =>
  (g.mode === "roll"
    ? rollWidthsOf(I, R).map((w) => ({ w, l: longestSheetOf(I, R) }))
    : [{ w: num(I.sheet.stockW), l: num(I.sheet.stockL) }]
  ).filter((s) => s.w > 0 && s.l > 0);

interface SheetSize {
  readonly sheetW: number;
  readonly sheetL: number;
}

/**
 * The sheet and number of a layout that can't hold the number typed for it: once that number is
 * kept, the sheets to order follow it, on the largest sheet the layout may use.
 */
const keptOnLayout = (
  I: PartitionInputs,
  R: PartitionRates,
  g: PartitionGeometry,
  part: PartitionPart | null,
): (SheetSize & { readonly up: number }) | null => {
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
const orderLinesOf = (
  I: PartitionInputs,
  g: PartitionGeometry,
  ctx: QuotingContext,
): ReadonlyArray<SheetLine> => {
  const boardLabel = boardLabelOf(I, ctx);
  const R = partitionRates(ctx);
  // Card 121: stock sheets take extra for spoilage; custom sheets and the roll none. Before it,
  // the settings' overs.
  const spoilage = Math.max(
    0,
    !I.cutting ? num(ctx.settings.oversPct) : g.mode === "stock" ? R.stockSpoilagePct : 0,
  );
  /** A sheet line: as typed, else as laid out, else `own`, the pieces' size. */
  const line = (
    { key, label }: Pick<SheetLine, "key" | "label">,
    part: PartitionPart | null,
    own: SheetSize,
    piecesPerUnit: number,
    pieceSqft: number,
  ): SheetLine => {
    const typed = I.orderSheets.find((o) => o.key === key);
    const auto = typed === undefined || typed.auto;
    const laid = part ? part.lay : g.set && { ...g.set, up: g.set.sets };
    const lay = !auto ? null : laid && laid.up > 0 ? laid : keptOnLayout(I, R, g, part);
    const { sheetW, sheetL } = lay ?? (auto ? own : typed);
    return {
      key,
      label,
      sheetW,
      sheetL,
      up: lay ? lay.up : Math.max(1, Math.round(numOr(typed?.up, 1))),
      piecesPerUnit,
      oversPct: Math.max(0, numOr(typed?.oversPct, spoilage)),
      boardLabel,
      pieceSqft,
    };
  };
  if (setsLayoutOf(I, g.cell)) {
    // Typed by hand with nothing typed yet: one row of a partition's pieces end to end.
    const row = { sheetW: g.H, sheetL: g.long * g.L + g.short * g.W };
    return [line({ key: PARTITION_SET_KEY, label: "Whole partitions" }, null, row, 1, g.pieceSqft)];
  }
  return g.parts.map((p) => line(p, p, { sheetW: p.w, sheetL: p.l }, p.ppu, p.sq));
};

/** The most the pieces' sheet can hold, whatever number was typed; null when it has no size. */
const mostOnSheet = (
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
    : [{ w: line.sheetW, l: line.sheetL }].filter((s) => s.w > 0 && s.l > 0);
  const sized = part ? part.w > 0 && part.l > 0 : g.H > 0 && g.L > 0 && g.W > 0;
  if (sheets.length === 0 || !sized) return null;
  const pieces = { h: g.H, longL: g.L, longN: g.long, shortL: g.W, shortN: g.short };
  return Math.max(
    ...sheets.map((s) => {
      const room = { w: s.w - 2 * t, l: s.l - 2 * t };
      return part
        ? mostInRows({ w: part.w, l: part.l }, room)
        : partitionSetsOnSheet(pieces, room.w + SHEET_SLACK_IN, room.l + SHEET_SLACK_IN).sets;
    }),
  );
};

/** The numbers a sheet typed above what the pieces' sheet, or their layout, can hold. */
export const partitionOverLayout = (
  I: PartitionInputs,
  ctx: QuotingContext,
): ReadonlyArray<OverLayout> => {
  const R = partitionRates(ctx);
  const g = partitionGeometry(I, R);
  return orderLinesOf(I, g, ctx).flatMap((line) => {
    if (!(line.piecesPerUnit > 0)) return [];
    const part = g.parts.find((p) => p.key === line.key) ?? null;
    const byHand = I.orderSheets.some((o) => o.key === line.key && !o.auto);
    const typed = byHand ? line.up : typedOnLayout(I, g, part);
    if (!(typed > 1)) return [];
    const what = part === null ? "whole partitions" : part.label.toLowerCase();
    return overLayout(line.key, what, typed, mostOnSheet(I, R, g, line, part, !byHand));
  });
};

const sizeText = (w: number, l: number) => (w > 0 && l > 0 ? byText(w, l) : "—");
/** "4 up". Always whole: a number up is rounded as it is read. */
const upText = (u: number) => `${u} up`;

type Layout = PartitionSetLayout | PartitionPieceLayout;
const onSheetText = (lay: Layout) =>
  `on ${byText(lay.sheetW, lay.sheetL)}${lay.die ? ` (die ${byText(lay.die.w, lay.die.l)})` : ""}${
    lay.roll ? ` from a ${inText(num(lay.rollW))}" roll` : ""
  }`;
const trimText = (lay: Layout) =>
  lay.trimPct > 0.05 ? ` · trim ${lay.trimPct.toFixed(1)}%` : " · no trim";

/** "4 up on 40 × 54 · 4 rows of 2 long + 3 short · no trim". */
const setText = (lay: PartitionSetLayout) =>
  `${lay.sets} up ${onSheetText(lay)} · ${partitionStripsText(lay)}, rows ${
    lay.run === "length" ? "along the Length" : "across the Width"
  }${trimText(lay)}`;

/** "4 up (2 × 2) on 40 × 54 · no trim"; null when the piece is not laid out. */
const layText = ({ lay }: PartitionPart) =>
  lay && lay.up > 0
    ? `${lay.up} up (${lay.cols} × ${lay.rows}) ${onSheetText(lay)}${trimText(lay)}`
    : null;

/**
 * "Die cut, pieces separately: a die for each piece, 1\" trim": both sides of the trim together,
 * as every die-cut quote says it. Blank for a quote from before card 121.
 */
const cuttingTextOf = (I: PartitionInputs, g: PartitionGeometry, dies: number) => {
  const c = I.cutting;
  if (!c) return "";
  const die = c.method === "diecut";
  const trim = die ? `, ${inText(2 * num(c.dieTrim))}" trim` : "";
  if (g.cell.pad) return `${die ? "Die cut" : "Slotted"}${trim}`;
  if (!die) {
    return c.together
      ? "Slotted, pieces together: strips on one sheet"
      : "Slotted, pieces separately: a sheet for each piece";
  }
  return c.together
    ? `Die cut, pieces together: one die of whole partitions${trim}`
    : `Die cut, pieces separately: ${dies === 2 ? "a die for each piece" : "one die (the pieces are the same)"}${trim}`;
};

/** Round 17/18: approximate cell size from the box size, cell count and thickness. */
export const partitionCellSize = (
  I: PartitionInputs,
  g: PartitionGeometry,
  R: PartitionRates,
  ctx: QuotingContext,
) => {
  let cal = num(R.cal.chip) || 0.0625;
  if (I.material === "board") {
    const f = String(I.board.flute ?? "").toUpperCase();
    // The boxes' allowance table (the same calipers the boxes use), when it has been saved.
    const allow = recordOf(recordOf(ctx.savedRates("boxes")).allow);
    const key = isRecord(allow[f]) || R.cal[f] !== undefined ? f : isDW(I) ? "BC" : "C";
    cal = aboveZero(recordOf(allow[key]).cal, num(R.cal[key]));
  }
  return {
    l: div(g.L - g.short * cal - (g.air?.ends ? 2 * g.air.width : 0), g.cellsAlong || 1),
    w: div(g.W - g.long * cal - (g.air?.sides ? 2 * g.air.width : 0), g.cellsAcross || 1),
    cal,
  };
};

/**
 * How the partitions go on a pallet (`partition/pallet.ts`): assembled partitions collapsed
 * flat, or pads flat, in bundles on the box quotes' pallet. A partition shipped knocked down has
 * no worked-out pallet: only a typed quantity per pallet, else null.
 */
const palletOf = (
  I: PartitionInputs,
  g: PartitionGeometry,
  R: PartitionRates,
  ctx: QuotingContext,
): PartitionPallet | null => {
  const typed = Math.max(0, num(I.pallet.perPallet));
  if (!g.cell.pad && !I.assembly && !(typed > 0)) return null;
  const { cal: caliper } = partitionCellSize(I, g, R, ctx);
  const shipped = g.cell.pad
    ? { w: g.W, l: g.L, thickness: caliper }
    : I.assembly
      ? collapsedPartition({ ...g, caliper, boardsPerPiece: R.collapsedBoardsPerPiece })
      : { w: 0, l: 0, thickness: 0 };
  const B = boxesRates(ctx.savedRates("boxes"));
  return partitionPallet(
    shipped,
    I.pallet.bundleQty ?? R.bundleQty,
    {
      pallet: {
        w: aboveZero(I.pallet.palletW, num(B.palletWidthIn)),
        l: aboveZero(I.pallet.palletL, num(B.palletLengthIn)),
      },
      overhang: num(B.palletOverhangIn),
      maxHeight: aboveZero(I.pallet.loadHeight, num(B.palletLoadHeightIn)),
      trailer: { w: num(B.truckWidthIn), l: num(B.truckLengthIn) },
      palletsHigh: num(B.palletsHigh),
    },
    typed,
  );
};

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);

/** A piece with no size yet is endlessly many up: as one. */
const sheetsPerPartition = (l: SheetLine) => l.piecesPerUnit / numOr(l.up, 1);

/** Everything about a quote that its quantities share. */
const prepare = (I: PartitionInputs, ctx: QuotingContext) => {
  const R = partitionRates(ctx);
  const g = partitionGeometry(I, R);
  const lines = orderLinesOf(I, g, ctx);
  const on = partitionMachinesOn(I);
  const ben = benefitsTotal(ctx.settings);
  const dw = isDW(I);
  const sheetsPer = sum(lines.map(sheetsPerPartition));
  const slotN = slotterSetups(g);
  const dieN = diesFor(I, g);
  const setupsOf = (k: PartitionMachineKey) =>
    k === "slotter" ? slotN : isDieCutter(k) ? dieN : 1;
  /** Pieces, sheets or partitions a machine runs for one partition. */
  const unitsPer = (mc: PartitionMachine) =>
    mc.basis === "partition" ? 1 : mc.basis === "sheet" ? sheetsPer : g.pieces;
  const running = COST_ORDER.filter((k) => on[k]);
  const pallet = palletOf(I, g, R, ctx);
  return {
    I,
    R,
    ctx,
    g,
    lines,
    on,
    running,
    ben,
    dw,
    sheetsPer,
    slotN,
    /** Dies, so die cutter set-ups, a run takes (card 121). */
    dieN,
    setupsOf,
    unitsPer,
    setupTotal: running.reduce(
      (a, k) => a + partitionMachSetup(R.machines[k], ben) * setupsOf(k),
      0,
    ),
    perMach: Object.fromEntries(
      COST_ORDER.map((k) => {
        const mc = R.machines[k];
        return [k, on[k] ? partitionMachPerPc(mc, ben, dw) * unitsPer(mc) : 0];
      }),
    ) as Record<PartitionMachineKey, number>,
    strip: on.strip ? R.stripPerPc * I.stripDiff * g.pieces : 0,
    assembly: I.assembly ? num(g.cell.manual) : 0,
    gp: gpFraction(numOr(I.gpPct, R.gpPct)),
    disc: Math.max(0, Math.min(100, num(I.discountPct))) / 100,
    usd: aboveZero(ctx.settings.usdSell, 1.32),
    fromSheets: I.costFromSheets && !I.cutting,
    /** Card 121: the board is the whole sheets (or roll) used, with the quote's waste on top. */
    sheetsUsed: I.cutting !== undefined,
    pallet,
    perPallet: pallet?.facts.perPallet ?? 0,
  };
};
type Prepared = ReturnType<typeof prepare>;

interface ColSpec {
  readonly key: string;
  readonly label: string;
  readonly qty: number;
  /** Sq ft column: its bracket. */
  readonly bracket: number | null;
  readonly bIdx: number;
}

const qtySpec = (q: number, g: PartitionGeometry): ColSpec => ({
  key: `q${q}`,
  label: columnLabel("qty", q),
  qty: q,
  bracket: null,
  bIdx: partitionChipBracketIdx(q * g.sqft),
});

const columnSpecs = (
  { columns }: PartitionInputs,
  g: PartitionGeometry,
  ctx: QuotingContext,
): ReadonlyArray<ColSpec> => {
  if (columns.mode !== "sqft") {
    const qtys = new Set(columns.values.map((v) => Math.round(num(v))).filter((q) => q > 0));
    return [...qtys].map((q) => qtySpec(q, g));
  }
  const brackets = columns.values
    .map(num)
    .filter((s) => s > 0)
    .map((s) => ({
      key: `s${s}`,
      label: columnLabel("sqft", s),
      qty: g.sqft > 0 ? Math.ceil(s / g.sqft - 1e-9) : 0,
      bracket: s,
      bIdx: partitionChipBracketIdx(s),
    }));
  if (!columns.small || columns.small.show === false) return brackets;
  const small = {
    key: "small",
    label: `<${intText(num(boxesRates(ctx.savedRates("boxes")).smallSqft))} sq ft`,
    qty: wholeNumber(columns.small.qty),
    bracket: null,
    bIdx: 0,
  };
  return [small, ...brackets];
};

const chipPrice = (I: PartitionInputs, R: PartitionRates, idx: number) => {
  const p = I.chipPrices.length ? I.chipPrices : R.chip.prices;
  const v = p[idx];
  return v === undefined || !Number.isFinite(v) ? num(p[p.length - 1]) : v;
};

/** Your own $/MSF, 0 when none is in use: a board typed on the quote carries its own price. */
const typedMsf = (I: PartitionInputs) => (I.board.custom ? 0 : num(I.msfOverride));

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
  return g.parts.flatMap(({ lay, ppu }) =>
    lay !== null && ppu > 0
      ? [{ size: shortSideFirst(lay), area: (ppu * lay.sheetW * lay.sheetL) / lay.up }]
      : [],
  );
};

interface Priced {
  readonly column: CalcColumn;
  readonly bp: BoardResolution | null;
  readonly boardWarnings: ReadonlyArray<string>;
}

const priceColumn = (C: Prepared, c: ColSpec): Priced => {
  const { I, R, ctx, g, perMach } = C;
  const qty = c.qty;
  const sqftTotal = qty * g.sqft;
  const orderSheets = C.lines.map((l) => sheetOrder(l, qty));
  const orderMsf = sum(orderSheets.map((o) => o.msf));
  const boardWarnings: Array<string> = [];
  /** Each sheet's book price: the insert charge is once an order, on the whole board. */
  const bought: Array<BoardResolution> = [];
  let firstBp: BoardResolution | null = null;
  let unpriced: string | null = null;
  let boardSetup = 0;
  /** $/MSF of the board bought in `sheet`, as part of `msf`, or of the chipboard in a bracket. */
  const perMsf = (sheet: SheetSize | null, msf: number, chipIdx: number): number => {
    if (I.material !== "board") {
      const price = chipPrice(I, R, chipIdx);
      if (!(price > 0)) unpriced ??= "no chipboard price per MSF";
      return price;
    }
    const size = sheet && shortSideFirst(sheet);
    const bp = ctx.board.resolve(size && size.sheetW > 0 ? { ...I.board, ...size } : I.board, msf);
    firstBp ??= bp;
    if (typedMsf(I) > 0) return typedMsf(I);
    if (!(bp.ok && Number.isFinite(bp.perMSFCAD) && bp.perMSFCAD > 0)) {
      const why = bp.ok ? "the price book gives $0/MSF" : (bp.reason ?? "no price book prices it");
      unpriced ??= why;
      boardWarnings.push(`Board price: ${why} — enter your $/MSF for this board.`);
      return 0;
    }
    boardSetup = Math.max(boardSetup, num(bp.setupCharge));
    bought.push(bp);
    boardWarnings.push(...bp.warnings);
    return bp.perMSFCAD;
  };
  let msfPrice = 0;
  let material = 0;
  if ((C.sheetsUsed || C.fromSheets) && qty > 0) {
    // `sheetsUsed`: whole sheets for the quantity (roll sheets at the roll's full width) with the
    // quote's waste on top; the stock sheets' spoilage is in what is taken from stock, not the
    // price. `fromSheets`: the sheets ordered, overs included.
    const sqft = orderSheets.map((o) =>
      C.sheetsUsed
        ? ((o.sheetsNet * o.sheetW * o.sheetL) / 144) * (1 + g.waste / 100)
        : o.sheets * ((o.sheetW * o.sheetL) / 144),
    );
    const used = sum(sqft);
    const [msf, chipIdx] = C.sheetsUsed
      ? [(c.bracket || used) / 1000, c.bracket ? c.bIdx : partitionChipBracketIdx(used)]
      : [orderMsf, partitionChipBracketIdx(orderMsf * 1000)];
    const prices = orderSheets.map((o) => perMsf(o, msf, chipIdx));
    msfPrice = prices[0] ?? 0;
    material = sum(prices.map((price, i) => ((sqft[i] as number) / 1000) * price)) / qty;
  } else {
    const laidOut = boardSheets(g);
    const sheets = laidOut.length ? laidOut : [{ size: null, area: 1 }];
    const prices = sheets.map((s) => perMsf(s.size, (c.bracket || sqftTotal) / 1000, c.bIdx));
    const first = prices[0] ?? 0;
    // Pieces on sheets of different sizes can differ in price: the average over their board.
    msfPrice = prices.every((p) => p === first)
      ? first
      : div(
          sum(sheets.map((s, i) => (prices[i] as number) * s.area)),
          sum(sheets.map((s) => s.area)),
        );
    material = (msfPrice * g.sqft) / 1000;
  }
  const production = div(R.productionCharge, qty);
  const setup = div(C.setupTotal, qty);
  const bSetup = div(boardSetup, qty);
  const insert = div(Math.max(0, ...bought.map((bp) => insertChargeOf(bp, material * qty))), qty);
  // rl-erp's order, so the floats match, then RL One's insert charge.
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
  const gp = own === undefined ? C.gp : gpFraction(num(own));
  // The customer's own material comes out of the price at cost: labour keeps the whole margin.
  const supplied = I.boardSupplied ? material + bSetup + insert : 0;
  const cost = total - supplied;
  const selling = total / (1 - gp) - supplied;
  const cad = selling * (1 - C.disc);
  const machineHrs = C.running.reduce((a, k) => {
    const mc = R.machines[k];
    return a + num(mc.setupHrs) * C.setupsOf(k) + div(qty * C.unitsPer(mc), machSpeed(mc, C.dw));
  }, 0);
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
    orderMsf,
    pallets: C.perPallet > 0 && qty > 0 ? Math.ceil(qty / C.perPallet - 1e-9) : null,
  };
  for (const o of orderSheets) values[`os_${o.key}`] = o.sheets;
  return {
    column: {
      key: c.key,
      label: c.label,
      qty,
      sqft: sqftTotal,
      msf: !(C.fromSheets || C.sheetsUsed) ? sqftTotal / 1000 : qty > 0 ? orderMsf : 0,
      costPerPc: cost,
      pricePerPc: cad,
      total: cad * qty,
      marginPct: marginOf(cad, cost),
      gpPct: gp * 100,
      labourHrs: qty ? machineHrs + div(qty * Math.max(0, C.assembly), R.manualHourly) : 0,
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
  };
};

interface Die {
  readonly key: "die" | "die2";
  /** What it cuts, when the run takes two (card 121). */
  readonly of: "" | "long pieces" | "short pieces";
  readonly cost: number;
  readonly toConfirm: true | undefined;
  readonly status: ToolingStatus | undefined;
}

/** The dies a die-cut run takes. */
const diesOf = (I: PartitionInputs, dieN: number): ReadonlyArray<Die> => {
  const first = {
    key: "die",
    cost: num(I.dieCost),
    toConfirm: I.dieToConfirm,
    status: I.dieStatus,
  } as const;
  if (dieN !== 2) return [{ ...first, of: "" }];
  const c = I.cutting;
  return [
    { ...first, of: "long pieces" },
    {
      key: "die2",
      of: "short pieces",
      cost: num(c?.die2Cost),
      toConfirm: c?.die2ToConfirm,
      status: c?.die2Status,
    },
  ];
};

const dieCharge = (d: Die) =>
  oneTimeCharge(
    { key: d.key, label: `Cutting die${d.of && `, ${d.of}`}`, kind: "die" },
    d.cost,
    d.toConfirm,
    d.status,
  );

const calcFull = (I: PartitionInputs, ctx: QuotingContext, nested: boolean): CalcResult => {
  const C = prepare(I, ctx);
  const { R, g, lines, on } = C;
  const warnings: Array<string> = [];
  if (!(g.sqft > 0)) warnings.push("Enter the partition dimensions to price this.");
  else if (!g.cell.pad && !(g.L > 0 && g.W > 0 && g.H > 0)) {
    warnings.push("Enter the partition's length, width and height: it is priced without one.");
  }
  const specs = columnSpecs(I, g, ctx);
  if (!specs.length) warnings.push("Add at least one price column.");
  const dies = dieCuts(on) ? diesOf(I, C.dieN) : [];
  for (const d of g.sqft > 0 ? dies : []) {
    const said = d.cost > 0 || d.toConfirm || d.status !== undefined || I.dieRef !== undefined;
    if (!said) warnings.push(dieNotSaid(d.of && `${d.of}' `));
  }
  if (I.material === "board" && !g.cell.pad) {
    const flute = boardFluteNotListed(I.board, "the cell size", ctx);
    if (flute !== null) warnings.push(flute);
  }
  if (dieCuts(on) && !(partitionMachPerPc(R.machines[I.dcMachine], C.ben, C.dw) > 0)) {
    warnings.push(noCutterRate(I.dcMachine, "Partitions"));
  }
  const stockSheet = byText(I.sheet.stockW, I.sheet.stockL);
  if (g.set !== null && !(g.set.sets > 0)) {
    const typedSets = wholeNumber(I.sheet.sets);
    const where =
      g.mode === "roll"
        ? "off the roll — check the roll width and longest sheet"
        : `on the ${stockSheet} sheet — enter a larger stock sheet`;
    warnings.push(
      typedSets > 0
        ? `${intText(typedSets)} whole partitions don’t fit ${where}, or type fewer a sheet.`
        : `A whole partition (${g.long} long and ${g.short} short pieces ${inText(g.H)} high) doesn’t fit ${where}.`,
    );
  }
  if (g.mode !== "manual" && g.set === null) {
    const [lessTrim, orFewer] = cutDie(I)
      ? [" less the die trim", " or fewer out on the die"]
      : ["", ""];
    const where =
      g.mode === "roll"
        ? "on the roll width / sheet length — check the roll width and longest sheet."
        : `on the ${stockSheet} sheet${lessTrim} — enter a larger stock sheet${orFewer}.`;
    for (const p of g.parts) {
      if (!layText(p)) warnings.push(`${p.label} (${byText(p.w, p.l)}) don’t fit ${where}`);
    }
  }
  if (C.fromSheets || (C.sheetsUsed && g.mode === "manual")) {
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
  const columns = priced.map((p) => p.column);
  if (I.material !== "board" && columns.some((c) => c.unpriced !== undefined)) {
    warnings.push("Enter the chipboard's $/MSF: a quantity is priced without it.");
  }
  warnings.push(...new Set(priced.flatMap((p) => p.boardWarnings)));

  const rows: Array<CalcRow> = [];
  const row = (
    key: string,
    label: string,
    fmt: CalcRow["fmt"] = "money4",
    more: Pick<CalcRow, "strong" | "section"> = {},
  ) => rows.push({ key, label, fmt, ...more });
  row("nParts", "Partitions required", "int", { section: "Material" });
  for (const l of lines) {
    row(
      `os_${l.key}`,
      `Sheets to order — ${l.label} ${sizeText(l.sheetW, l.sheetL)} · ${upText(l.up)}`,
      "int",
    );
  }
  const [msfFrom, materialLabel] = C.fromSheets
    ? [" (ordered sheets)", "Material / partition — from ordered sheets"]
    : C.sheetsUsed
      ? [" (sheets used)", "Material / partition — from the sheets used"]
      : ["", "Material cost / partition"];
  row("msfPrice", `Material cost / MSF${msfFrom}`, "money");
  row("matPart", materialLabel);
  row("prodCharge", "Production costs", "money4", { section: "Production" });
  if (on.sheeter) row("sheeterPc", "Sheeter");
  if (on.guillotine) row("guillotinePc", "Guillotine");
  if (on.slotter) row("slotterPc", "Slotter");
  if (dieCuts(on)) row("diecutPc", `${DIE_CUTTER_LABELS[I.dcMachine]} die cutter`);
  if (on.strip) row("stripPc", "Stripping");
  if (I.assembly) row("assemblyPc", "Assembly");
  row("setupPart", "Set-up charge");
  if (columns.some((c) => c.values.boardSetupPart)) row("boardSetupPart", "Board supplier set-up");
  if (columns.some((c) => c.values.insertCharge)) row("insertCharge", INSERT_CHARGE_TEXT);
  row("prodPer", "Production cost / partition");
  row("costPart", "Total cost / partition", "money4", { strong: true });
  row("gpShown", "Gross profit", "pct", { section: "Price" });
  row(
    "selling",
    `Selling price${I.boardSupplied ? ", labour only (full price less material)" : ""}`,
  );
  if (C.disc > 0) row("discountShown", "Less discount", "pct");
  row("cadSell", "CAD selling price / partition", "money4", { strong: true });
  row("orderTotal", "Order total", "money", { strong: true });
  row("usdSell", `US$ selling price (÷ ${C.usd})`);
  if (!I.boardSupplied) row("labourOnly", "Labour-only sell");
  if (C.perPallet > 0) {
    row("pallets", `Pallets (${intText(C.perPallet)} per pallet)`, "int", { section: "Shipping" });
  }

  const summary: Array<{ label: string; value: string }> = [];
  const say = (label: string, value: string) => summary.push({ label, value });
  say(
    "Cut",
    I.cutting
      ? cuttingTextOf(I, g, C.dieN)
      : "as ticked (quoted before slotted or die cut layouts)",
  );
  say(
    "Partition",
    g.cell.pad
      ? g.cell.name
      : `${g.cell.name} — ${g.cellsAlong} × ${g.cellsAcross} cells${airText(g)}, ${g.long} long + ${g.short} short pieces`,
  );
  say(
    "Size (L × W × H)",
    `${byText(g.L, g.W, g.H)} in${I.metric ? ` (from ${mmText(I)} × ${R.metricFactor})` : ""}`,
  );
  say("Sq ft per partition", g.sqft.toFixed(4));
  const waste = ` + ${g.waste}% waste`;
  say(
    "Material method",
    C.fromSheets
      ? "ordered sheets incl. overs (Cost from ordered sheets)"
      : C.sheetsUsed
        ? `whole sheets used${g.mode === "roll" ? " (roll footage at the roll's width)" : ""}${waste}`
        : g.laid
          ? `sheet area ${g.set !== null ? "÷ partitions a sheet" : "per piece"} incl. trim${waste}`
          : `piece area${waste}${g.mode === "manual" ? " (sheets typed by hand)" : ""}`,
  );
  const firstBoard = priced.find((p) => p.bp?.ok)?.bp;
  const priceFrom =
    typedMsf(I) > 0
      ? ` — your $/MSF ${money(typedMsf(I))}`
      : firstBoard
        ? ` — ${firstBoard.label}`
        : "";
  say(
    "Material",
    I.material === "board"
      ? `${ctx.board.label(I.board)}${priceFrom}`
      : `${I.chipLabel || "Chipboard / special"} ($/MSF by bracket)`,
  );
  if (g.set !== null && g.set.sets > 0) say("Layout — whole partitions", setText(g.set));
  for (const p of g.parts) {
    const text = layText(p);
    if (text) say(`Layout — ${p.label}`, text);
  }
  if (!g.cell.pad && g.cell.name) {
    const cs = partitionCellSize(I, g, R, ctx);
    say("Cell size (about)", `${byText(cs.l, cs.w)} in`);
  }
  for (const d of dies) {
    const [charge] = dieCharge(d);
    const ref = d.key === "die" && I.dieRef ? `die ${I.dieRef}: ` : "";
    const amount = charge
      ? oneTimeAmountText(charge)
      : ref
        ? "no charge"
        : "enter the die cost (or 0 for an existing die)";
    say(`Cutting die${d.of && ` — ${d.of}`}`, `${ref}${amount}`);
  }
  if (!I.assembly) say("Assembly", "shipped knocked down (unassembled)");
  for (const l of lines) {
    say(
      `Order — ${l.label}`,
      `${sizeText(l.sheetW, l.sheetL)} · ${upText(l.up)}${
        l.key === PARTITION_SET_KEY ? " (whole partitions)" : ""
      }${l.piecesPerUnit !== 1 ? ` · ${l.piecesPerUnit} per partition` : ""}${
        l.oversPct > 0 ? ` · +${l.oversPct}% ${oversWordOf("partition", I)}` : ""
      }`,
    );
  }
  if (!g.cell.pad) {
    say("Rule inches — large piece", `${inText(g.ruleLarge)}"`);
    say("Rule inches — small piece", `${inText(g.ruleSmall)}"`);
  }
  if (dies.length === 2) say("Die cutter set-ups", "2 — a die for each piece");
  if (on.slotter && !g.cell.pad) {
    say(
      "Slotter set-ups",
      C.slotN === 2
        ? "2 — long and short pieces are set up separately"
        : "1 — square, same slots both ways",
    );
  }
  say("Set-up charges", `${money(C.setupTotal)} per run`);
  say("US$ rate", `CAD ÷ ${C.usd}`);
  if (C.pallet !== null) say("Pallet", partitionPalletText(C.pallet));

  return {
    columns,
    rows,
    summary,
    warnings,
    nearBreaks: nested ? [] : nearBreakList(C, priced),
    oneTime: dies.flatMap(dieCharge),
    alternatives: nested ? [] : sheetAlternative(C, columns),
    ...(C.pallet === null ? {} : { pallet: C.pallet.facts }),
  };
};

/**
 * Round 17: a quantity close to the next material price break (chipboard by total sq ft, or
 * the board book's next tier), offered with its price.
 */
const nearBreakList = (C: Prepared, priced: ReadonlyArray<Priced>): ReadonlyArray<NearBreak> => {
  const { I, g, ctx } = C;
  if (I.columns.mode !== "qty" || !(g.sqft > 0)) return [];
  if (I.material === "board" && typedMsf(I) > 0) return [];
  const pct = num(ctx.settings.nearBreakPct) || 15;
  const nextBreak = (sqft: number, bp: BoardResolution | null) => {
    if (I.material === "board") {
      if (!bp?.ok || !bp.nextTier) return null;
      const { minMsf, label } = bp.nextTier;
      return { at: minMsf * 1000, name: `${bp.supplier || "the supplier"} ${label}` };
    }
    const at = PARTITION_CHIP_BREAKS.find((x) => x > sqft + 1e-6);
    return at === undefined ? null : { at, name: `chipboard ${intText(at)} sq ft` };
  };
  const taken = new Set(I.columns.values.map((x) => Math.round(num(x))));
  return priced.flatMap(({ column: c, bp }) => {
    const sqft = c.qty * g.sqft;
    const next = nextBreak(sqft, bp);
    if (!next || !(next.at > sqft + 1e-6) || (next.at - sqft) / next.at > pct / 100) return [];
    const qty = Math.ceil(next.at / g.sqft - 1e-9);
    if (taken.has(qty)) return [];
    taken.add(qty);
    const { pricePerPc } = priceColumn(C, qtySpec(qty, g)).column;
    return [
      {
        columnKey: c.key,
        qty,
        pricePerPc,
        note: `${intText(c.qty)} partitions is close to the ${next.name} break. ${intText(qty)} (+${intText(qty - c.qty)}) reach it: ${unitPriceText(pricePerPc)} each vs ${unitPriceText(c.pricePerPc)}.`,
      },
    ];
  });
};

/** Round 17: price the other corrugated sheet choice (stock ↔ custom no-trim), offered where cheaper. */
const sheetAlternative = (
  C: Prepared,
  columns: ReadonlyArray<CalcColumn>,
): ReadonlyArray<Alternative> => {
  const { I, g, ctx } = C;
  if (!(g.mode === "stock" || g.mode === "custom") || !g.laid) return [];
  const other = g.mode === "custom" ? "stock" : "custom";
  const layouts = g.set !== null ? [g.set] : g.parts.map((p) => p.lay);
  if (other === "custom" && layouts.every((lay) => (lay?.trimPct ?? 0) < 0.05)) return [];
  const inputs = { ...I, sheet: { ...I.sheet, mode: other } } as const;
  const sub = calcFull(inputs, ctx, true);
  const prices: Record<string, number> = {};
  let better = false;
  columns.forEach((c, i) => {
    const o = sub.columns[i];
    if (!o || !(c.qty > 0)) return;
    prices[c.key] = o.pricePerPc;
    if ((c.pricePerPc - o.pricePerPc) * c.qty > 0.005) better = true;
  });
  if (!better) return [];
  const set = g.set !== null ? partitionGeometry(inputs, C.R).set : null;
  const up = set ? `, ${set.sets} up` : "";
  const customSheets = g.parts.map(({ lay }) =>
    byText(num(lay?.custom?.sheetW), num(lay?.custom?.sheetL)),
  );
  const label =
    other === "stock"
      ? `Stock sheet ${byText(I.sheet.stockW, I.sheet.stockL)}${up}`
      : set
        ? `Custom sheet ${byText(set.sheetW, set.sheetL)}${up}`
        : `Custom sheets (${customSheets.join(", ")})`;
  return [{ key: `sheet-${other}`, label, pricePerPc: prices, patch: { sheet: inputs.sheet } }];
};

const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const nullableNum = (v: unknown): number | null => {
  const n = numOr(v, Number.NaN);
  return Number.isFinite(n) ? n : null;
};
const positiveOrNull = (v: unknown) => aboveZero(v, 0) || null;

const normalizeBoard = (raw: unknown, d: BoardSpec): BoardSpec => {
  if (!isRecord(raw)) return clone(d);
  const upgrades = Object.entries(recordOf(raw.upgrades)).filter(
    (e): e is [string, boolean | string] => typeof e[1] === "boolean" || typeof e[1] === "string",
  );
  return {
    wall: raw.wall === "DW" || raw.wall === "SW" ? raw.wall : d.wall,
    flute: raw.flute === null ? null : typeof raw.flute === "string" ? raw.flute : d.flute,
    grade: str(raw.grade, d.grade),
    liner:
      raw.liner === "white" || raw.liner === "coated" || raw.liner === "kraft"
        ? raw.liner
        : d.liner,
    upgrades: Object.fromEntries(upgrades),
    supplier: str(raw.supplier, d.supplier),
    ...(Array.isArray(raw.extras)
      ? { extras: raw.extras.filter((x): x is string => typeof x === "string") }
      : {}),
    ...(typeof raw.whiteTo === "string" ? { whiteTo: raw.whiteTo } : {}),
    ...customBoardPart(raw),
  };
};

const chipKey = (i: number) => `chip${i}`;

/**
 * The chipboard's $/MSF at today's Setup prices (`copied-rates.ts`). A quote with no record of
 * them, on a stock of another name, keeps its own: the prices are that stock's.
 */
const partitionAtTodaysRates = (I: PartitionInputs, ctx: QuotingContext): PartitionInputs => {
  const R = partitionRates(ctx);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!I.setupFigures && !same(chipGradeOf(I, R), R.chip.label)) return I;
  const { values, setupFigures } = refreshFigures(
    Object.fromEntries(
      I.chipPrices.map((onQuote, i) => [chipKey(i), { onQuote, today: R.chip.prices[i] }]),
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
      small: { show: true, qty: R.smallQty },
    },
    cellType: PARTITION_DEFAULT_CELL.name,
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
    setupFigures: Object.fromEntries(R.chip.prices.map((p, i) => [chipKey(i), num(p)])),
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
      stockW: R.stock.w,
      stockL: R.stock.l,
      rollW: 0,
      maxL: R.maxSheetL,
      layout: "sets",
      sets: 0,
    },
    pallet: { perPallet: 0, bundleQty: null, palletW: null, palletL: null, loadHeight: null },
    wastePct: R.wastePct,
    gpPct: R.gpPct,
    discountPct: 0,
    costFromSheets: false,
    orderSheets: [],
    cutting: defaultCutting("diecut", R),
  };
};

/** A new quote's cutting: pieces together, the rates' die trim, dies worked out. */
export const defaultCutting = (
  method: PartitionCutting["method"],
  R: PartitionRates,
): PartitionCutting => ({
  method,
  together: true,
  dieTrim: Math.max(0, R.dieTrim),
  dies: { long: { ...NO_DIE }, short: { ...NO_DIE } },
  die2Cost: 0,
});

const normalizeDie = (raw: unknown): PartitionDieInput => {
  const d = recordOf(raw);
  return { out: wholeNumber(d.out), w: aboveZero(d.w, 0), l: aboveZero(d.l, 0) };
};

/** A stored cutting, or none for a quote saved before card 121 (it keeps its prices). */
const normalizeCutting = (raw: unknown, R: PartitionRates): Pick<PartitionInputs, "cutting"> => {
  if (!isRecord(raw)) return {};
  const d = defaultCutting(raw.method === "slotted" ? "slotted" : "diecut", R);
  const dies = recordOf(raw.dies);
  const { status: die2Status } = toolingStatusIf(raw.die2Status);
  return {
    cutting: {
      method: d.method,
      together: boolOr(raw.together, d.together),
      dieTrim: Math.max(0, numOr(raw.dieTrim, d.dieTrim)),
      dies: { long: normalizeDie(dies.long), short: normalizeDie(dies.short) },
      die2Cost: aboveZero(raw.die2Cost, 0),
      ...flagIf(raw, "die2ToConfirm"),
      ...(die2Status ? { die2Status } : {}),
    },
  };
};

/**
 * Switches a quote to card 121's cutting: slotted or die cut as its machines were ticked, its
 * pieces together or not as it was laid out. Its price can change (whole sheets, spoilage, die
 * trim); that is what switching is for.
 */
export const partitionWithCutting = (I: PartitionInputs, ctx: QuotingContext): PartitionInputs => {
  if (I.cutting) return I;
  const method = dieCuts(partitionMachinesOn(I)) ? "diecut" : "slotted";
  return {
    ...I,
    costFromSheets: false,
    cutting: {
      ...defaultCutting(method, partitionRates(ctx)),
      together: I.sheet.layout === "sets",
    },
  };
};

const partitionNormalize = (raw: unknown, ctx: QuotingContext): PartitionInputs => {
  const d = partitionDefaults(ctx);
  if (!isRecord(raw)) return d;
  const R = partitionRates(ctx);
  const custom = recordOf(raw.custom);
  const sheet = recordOf(raw.sheet);
  const pallet = recordOf(raw.pallet);
  const { status: dieStatus } = toolingStatusIf(raw.dieStatus);
  const dieRef = str(raw.dieRef, "").trim();
  const air = recordOf(raw.airCells);
  const ends = air.ends === true;
  const sides = air.sides === true;
  const chipPrices: ReadonlyArray<unknown> = Array.isArray(raw.chipPrices) ? raw.chipPrices : [];
  const bundleQty = nullableNum(pallet.bundleQty);
  return {
    columns: normalizeColumns(raw.columns, d.columns),
    cellType: str(raw.cellType, d.cellType),
    custom: {
      long: numOr(custom.long, d.custom.long),
      short: numOr(custom.short, d.custom.short),
      manual: numOr(custom.manual, d.custom.manual),
    },
    metric: boolOr(raw.metric, d.metric),
    L: numOr(raw.L, d.L),
    W: numOr(raw.W, d.W),
    H: numOr(raw.H, d.H),
    mmL: numOr(raw.mmL, d.mmL),
    mmW: numOr(raw.mmW, d.mmW),
    mmH: numOr(raw.mmH, d.mmH),
    material: raw.material === "board" ? "board" : "chip",
    chipLabel: str(raw.chipLabel, d.chipLabel),
    chipPrices: d.chipPrices.map((v, i) => numOr(chipPrices[i], v)),
    board: normalizeBoard(raw.board, d.board),
    msfOverride: nullableNum(raw.msfOverride),
    ...flagIf(raw, "boardSupplied"),
    ...(ends || sides
      ? { airCells: { ends, sides, width: Math.max(0, numOr(air.width, R.airCell)) } }
      : {}),
    sheeter: boolOr(raw.sheeter, d.sheeter),
    guillotine: boolOr(raw.guillotine, d.guillotine),
    slotter: boolOr(raw.slotter, d.slotter),
    diecut: boolOr(raw.diecut, d.diecut),
    dcMachine: PARTITION_DIE_CUTTERS.find((m) => m === raw.dcMachine) ?? "rotary",
    strip: boolOr(raw.strip, d.strip),
    stripDiff: Math.max(1, Math.min(3, Math.round(numOr(raw.stripDiff, d.stripDiff)))),
    dieCost: Math.max(0, numOr(raw.dieCost, d.dieCost)),
    ...flagIf(raw, "dieToConfirm"),
    ...(dieStatus ? { dieStatus } : {}),
    ...(dieRef ? { dieRef } : {}),
    assembly: boolOr(raw.assembly, d.assembly),
    ...flagIf(raw, "bothWays"),
    sheet: {
      mode:
        sheet.mode === "stock" || sheet.mode === "custom" || sheet.mode === "manual"
          ? sheet.mode
          : d.sheet.mode,
      stockW: numOr(sheet.stockW, d.sheet.stockW),
      stockL: numOr(sheet.stockL, d.sheet.stockL),
      rollW: Math.max(0, numOr(sheet.rollW, d.sheet.rollW)),
      maxL: numOr(sheet.maxL, d.sheet.maxL),
      // A quote saved before whole partitions on one sheet (Trello card 54) keeps each piece on
      // its own sheet, and so its prices, until someone changes it.
      layout: sheet.layout === "sets" ? "sets" : "pieces",
      sets: wholeNumber(sheet.sets),
    },
    pallet: {
      perPallet: wholeNumber(pallet.perPallet),
      bundleQty: bundleQty === null ? null : partitionBundleQty(bundleQty),
      palletW: positiveOrNull(pallet.palletW),
      palletL: positiveOrNull(pallet.palletL),
      loadHeight: positiveOrNull(pallet.loadHeight),
    },
    wastePct: Math.max(0, numOr(raw.wastePct, d.wastePct)),
    gpPct: numOr(raw.gpPct, d.gpPct),
    ...gpByColIfAny(raw),
    ...setupFiguresPart(raw),
    discountPct: numOr(raw.discountPct, d.discountPct),
    costFromSheets: boolOr(raw.costFromSheets, d.costFromSheets),
    orderSheets: Array.isArray(raw.orderSheets)
      ? raw.orderSheets.filter(isRecord).map((o) => ({
          key: str(o.key, ""),
          auto: o.auto !== false,
          sheetW: num(o.sheetW),
          sheetL: num(o.sheetL),
          up: Math.max(1, Math.round(numOr(o.up, 1))),
          oversPct: nullableNum(o.oversPct),
        }))
      : [],
    ...normalizeCutting(raw.cutting, R),
  };
};

/** The size as the customer gave it in millimetres; null on a partition quoted in inches. */
const mmText = (I: PartitionInputs) =>
  I.metric ? `${[I.mmL, I.mmW, I.mmH].map(num).join(" × ")} mm` : null;

const partitionDescribe = (I: PartitionInputs, ctx: QuotingContext): QuoteDescription => {
  const g = partitionGeometry(I, partitionRates(ctx));
  const material = `${plainBoardLabel(I, ctx)}${I.boardSupplied ? ", supplied by you" : ""}`;
  // A size given in millimetres is the customer's own, with the inches it makes beside it.
  const mm = mmText(I);
  const size = mm
    ? `${mm} (${[g.L, g.W, g.H].map(nearInches).join(" × ")} in)`
    : `${byText(g.L, g.W, g.H)} in`;
  return {
    title: g.cell.pad
      ? `Pad ${I.metric ? `${num(I.mmL)} × ${num(I.mmW)} mm` : byText(g.L, g.W)}`
      : `${g.cell.name} partition ${mm ?? byText(g.L, g.W, g.H)}`,
    dims: { length: r3(g.L), width: r3(g.W), depth: r3(g.H) },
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

/** The chipboard a partition is made of, as the quote names it. */
const chipGradeOf = (I: PartitionInputs, R: PartitionRates) => I.chipLabel || R.chip.label;

/** The layout behind a sheet line. */
const layoutOfLine = (g: PartitionGeometry, key: string): Layout | null =>
  key === PARTITION_SET_KEY ? g.set : (g.parts.find((p) => p.key === key)?.lay ?? null);

/** Chipboard off the roll: the rolls behind the sheets to order (none for corrugated). */
const rollOrdersOf = (
  I: PartitionInputs,
  g: PartitionGeometry,
  R: PartitionRates,
  sheets: ReadonlyArray<OrderSheet>,
): ReadonlyArray<RollOrder> => {
  if (g.mode !== "roll") return [];
  const { lbPerMSF, perTon } = R.chipRoll;
  const tonLbs = R.chipRoll.tonLbs || defaultPartitionRates().chipRoll.tonLbs;
  const grade = chipGradeOf(I, R);
  const widths = rollWidthsOf(I, R);
  return sheets
    .filter((s) => s.sheetW > 0 && s.sheetL > 0 && s.sheets > 0)
    .map(({ key, label, sheetW, sheetL, sheets: count }) => {
      const lay = layoutOfLine(g, key);
      const laidW = lay?.roll ? num(lay.rollW) : 0;
      // A sheet typed wider than the roll laid out comes off the narrowest roll that takes it.
      const wider = widths.filter((w) => w >= sheetW - 1e-9);
      const rollW =
        laidW > 0 && laidW >= sheetW - 1e-9
          ? laidW
          : wider.length > 0
            ? Math.min(...wider)
            : sheetW;
      // Bought by weight at the roll's full width, whatever the sheet is trimmed to.
      const msf = (count * rollW * sheetL) / 144 / 1000;
      const lbs = msf * lbPerMSF;
      return {
        key,
        label,
        grade,
        rollW,
        sheetL,
        sheets: count,
        linFt: Math.round((count * sheetL) / 12),
        msf: r3(msf),
        lbPerMsf: lbPerMSF,
        lbs: Math.round(lbs),
        tons: r3(lbs / tonLbs),
        perTon,
      };
    });
};

const rollOrderText = (r: RollOrder) =>
  `${r.key === PARTITION_SET_KEY ? "Sheet" : `Sheet ${r.label.toLowerCase()}`} off a ${r.grade} roll ${inText(r.rollW)}" wide: ${intText(r.sheets)} sheets × ${inText(r.sheetL)} in (${intText(r.linFt)} lin ft, ${r.msf} MSF, about ${intText(r.lbs)} lb). Order by weight: ${r.tons} tons at ${money(r.perTon)}/ton`;

/** "Cut long pieces 13 × 12: 4 up (2 × 2) from 48 × 80 stock sheet, trim 3.0%", as the job says it. */
const cutNote = (p: PartitionPart, mode: PartitionGeometry["mode"]) => {
  const { lay } = p;
  if (!lay || !(lay.up > 0)) return [];
  const die = lay.die ? `, die ${byText(lay.die.w, lay.die.l)}` : "";
  const trim = `trim ${lay.trimPct.toFixed(1)}%`;
  const from =
    mode === "roll"
      ? `sheeted from a ${inText(num(lay.rollW))}" roll, ${trim}`
      : mode === "custom"
        ? `custom sheet${lay.die ? "" : ", no trim"}`
        : `stock sheet, ${trim}`;
  return [
    `Cut ${p.label.toLowerCase()} ${byText(p.w, p.l)}: ${lay.up} up (${lay.cols} × ${lay.rows}) from ${byText(lay.sheetW, lay.sheetL)}${die} ${from}`,
  ];
};

/** What the job says of a die: whose it is, or that it has to be made. */
const dieNote = (d: Die) => {
  const name = d.of ? `Die for the ${d.of}` : "Die";
  if (isFreeTooling(d.status)) {
    return [`${name}: ${d.status === "customer" ? "the customer's" : "on file"}`];
  }
  if (d.toConfirm) return [`${name}: new die needed`];
  return d.cost > 0 ? [`${name}: new die needed (quoted ${money(d.cost)})`] : [];
};

/** Hand stripping speed on the route, sheets per hour (rl-erp's fixed 1,000). */
const STRIP_SHEETS_PER_HOUR = 1000;

const partitionRoute = (C: Prepared): ReadonlyArray<SpecRouteDraft> => {
  const { I, R, g, on } = C;
  // The job counts partitions, so every step's speed is partitions an hour: the machine's
  // pieces, sheets or partitions an hour over what one partition takes.
  const step = (
    machineKey: string,
    label: string,
    setupMinutes: number,
    runPerHour: number,
    machineCode: string | null,
  ): SpecRouteDraft => ({
    machineKey,
    label,
    setupMinutes,
    runPerHour: Math.round(runPerHour),
    basis: "pieces",
    operators: 1,
    machineCode,
  });
  const machine = (k: PartitionMachineKey, label: string, units: number) => {
    const mc = R.machines[k];
    const speed = div(machSpeed(mc, C.dw), Math.max(1e-9, units));
    return step(
      k,
      `${mc.label} — ${label}`,
      Math.round(num(mc.setupHrs) * 60),
      speed,
      mc.machineCode,
    );
  };
  /** A set-up, and a step, for each piece size (round 20) or die (card 121). */
  const perPiece = (k: PartitionMachineKey) =>
    g.parts
      .filter((p) => p.ppu > 0)
      .map((p) => {
        const { basis } = R.machines[k];
        const line = C.lines.find((l) => l.key === p.key);
        const sheets = line ? sheetsPerPartition(line) : C.sheetsPer;
        const out = isDieCutter(k) && line ? `, ${line.up} out` : "";
        return machine(
          k,
          `${p.key} pieces ${byText(g.H, p.l)}, ${p.ppu}/partition${out}`,
          basis === "partition" ? 1 : basis === "sheet" ? sheets : p.ppu,
        );
      });
  const onePass = (k: PartitionMachineKey) => {
    const mc = R.machines[k];
    const what =
      mc.basis === "partition"
        ? "assemble"
        : mc.basis === "sheet"
          ? `${r3(C.sheetsPer)} sheets/partition`
          : `${g.pieces} pieces/partition`;
    return [machine(k, what, C.unitsPer(mc))];
  };
  const strip = step(
    "strip",
    `Hand strip waste (difficulty ${I.stripDiff})`,
    0,
    div(STRIP_SHEETS_PER_HOUR, Math.max(1e-9, C.sheetsPer)),
    R.stripMachineCode,
  );
  const manual = num(g.cell.manual);
  return [
    ...PARTITION_MACHINE_ORDER.filter((k) => on[k]).flatMap((k) => [
      ...(C.setupsOf(k) === 2 ? perPiece(k) : onePass(k)),
      ...(isDieCutter(k) && on.strip ? [strip] : []),
    ]),
    ...(I.assembly && manual > 0
      ? [
          step(
            "assembly",
            `Manual assembly (${g.cell.name})`,
            0,
            div(R.manualHourly, manual),
            R.manualMachineCode,
          ),
        ]
      : []),
  ];
};

/**
 * A partition is one item with one price, its pieces tracked underneath (card 121), never a kit
 * of pieces.
 */
const partitionToSpec = (
  I: PartitionInputs,
  column: CalcColumn,
  ctx: QuotingContext,
): SpecDraft => {
  const C = prepare(I, ctx);
  const { R, g, on, pallet } = C;
  const material = boardLabelOf(I, ctx);
  const qty = column.qty;
  const sheets =
    column.orderSheets.length > 0 ? column.orderSheets : C.lines.map((l) => sheetOrder(l, qty));
  const perPallet = Math.round(C.perPallet);
  const dieCut = dieCuts(on);
  // The number names the die, whether it is one RL has or the new one this quote charges for.
  const dieRef = dieCut ? I.dieRef : undefined;
  const rolls = I.boardSupplied ? [] : rollOrdersOf(I, g, R, sheets);
  const sheetNotes = sheets
    .filter((s) => s.sheetW > 0 && !rolls.some((r) => r.key === s.key))
    .map((s) => {
      const overs =
        s.oversPct > 0
          ? ` (${intText(s.sheetsNet)} + ${s.oversPct}% ${oversWordOf("partition", I)})`
          : "";
      return `Order${s.key === PARTITION_SET_KEY ? "" : ` ${s.label}`}: Sheet ${sizeText(s.sheetW, s.sheetL)} · ${s.boardLabel} · ${upText(s.up)}: ${intText(s.sheets)} sheets${overs}`;
    });
  const jobNotes = [
    `Partition: ${g.cell.name}${airText(g)}`,
    `Size ${byText(g.L, g.W, g.H)} in (L × W × H)`,
    cuttingTextOf(I, g, C.dieN),
    ...(g.set !== null && g.set.sets > 0
      ? [
          `Cut whole partitions, ${g.long} long ${byText(g.H, g.L)} + ${g.short} short ${byText(g.H, g.W)} each: ${setText(g.set)}`,
        ]
      : g.parts.flatMap((p) => cutNote(p, g.mode))),
    I.assembly ? "" : SHIP_FLAT,
    pallet !== null && perPallet > 0 ? `Pallet: ${partitionPalletText(pallet)}` : "",
    ...(dieCut ? diesOf(I, C.dieN).flatMap(dieNote) : []),
    dieRef ? `Die: ${dieRef}` : "",
    g.cell.pad
      ? ""
      : `${g.long} long + ${g.short} short pieces · rule inches: large ${inText(g.ruleLarge)}", small ${inText(g.ruleSmall)}"`,
    `Material: ${material}${C.fromSheets ? " (costed from the ordered sheets)" : ""}`,
    `Quantity: ${intText(qty)} ${g.cell.pad ? "pads" : "partitions"}`,
    ...rolls.map(rollOrderText),
    ...sheetNotes,
  ].filter(Boolean);
  const desc = partitionDescribe(I, ctx);
  const mm = mmText(I);
  const floorNotes = [
    ...(mm ? [`Size as the customer gave it: ${mm}`] : []),
    ...(I.boardSupplied ? [suppliedBoardNote(plainBoardLabel(I, ctx))] : []),
    ...(I.assembly || g.cell.pad ? [] : [SHIP_FLAT]),
  ];
  const together = setsLayoutOf(I, g.cell);
  const stock = g.mode === "stock";
  /** A piece as a blank on the sheet it is cut from, as ordered. */
  const blankOf = (part: PartitionPart | undefined, key: string) => {
    const s = sheets.find((x) => x.key === key) ?? C.lines.find((x) => x.key === key);
    return {
      blankWidthIn: r3(part?.w ?? 0),
      blankLengthIn: r3(part?.l ?? 0),
      numberUp: Math.max(1, Math.round(s?.up ?? 1)),
      ...(s && s.sheetW > 0 && s.sheetL > 0
        ? { orderedSheet: { widthIn: s.sheetW, lengthIn: s.sheetL, custom: !stock } }
        : {}),
    };
  };
  const made = g.parts.filter((p) => p.ppu > 0);
  const first = made[0] ?? g.parts[0];
  // Pieces cut separately: the long pieces (or the pad) are the item's blank, the short pieces
  // its second, each on its own sheet. Together: one sheet of whole partitions.
  const second =
    !together && first?.key === "long" ? made.find((p) => p.key === "short") : undefined;
  const partition: SpecPartition = {
    cells: `${g.cell.name}${airText(g)}`,
    method: dieCut ? "diecut" : "slotted",
    together,
    dieTrimIn: dieTrimOf(I),
    pieces: made.map((p) => ({
      key: p.key,
      label: p.label,
      perUnit: p.ppu,
      heightIn: r3(p.w),
      lengthIn: r3(p.l),
      slots: p.key === "long" ? g.short : g.long,
    })),
    sheets: C.lines
      .filter((l) => l.sheetW > 0 && l.sheetL > 0 && l.piecesPerUnit > 0)
      .map((l) => {
        const lay = layoutOfLine(g, l.key);
        const die = lay?.sheetW === l.sheetW && lay.sheetL === l.sheetL ? lay.die : undefined;
        return {
          key: l.key,
          label: l.label,
          widthIn: r3(l.sheetW),
          lengthIn: r3(l.sheetL),
          up: l.up,
          stock,
          rollWidthIn: lay?.roll ? num(lay.rollW) : null,
          dieWidthIn: die?.w ?? null,
          dieLengthIn: die?.l ?? null,
        };
      }),
  };
  const corrugated = I.material === "board";
  return {
    style: g.cell.pad ? "Pad" : `Partition ${g.cellsAlong} × ${g.cellsAcross}`,
    description: desc.lines[0] ?? desc.title,
    lengthIn: r3(g.L),
    widthIn: r3(g.W),
    depthIn: r3(g.H),
    ...blankOf(first, together ? PARTITION_SET_KEY : (first?.key ?? "long")),
    dieCut,
    ...(dieRef ? { dieRef } : {}),
    printed: false,
    colours: 0,
    board: corrugated && !I.boardSupplied ? clone(I.board) : null,
    ...(corrugated && I.boardSupplied ? { suppliedBoard: clone(I.board) } : {}),
    boardLabel: material,
    // Chipboard is always sheeted off a roll.
    ...(!corrugated && !I.boardSupplied ? { rollGrade: chipGradeOf(I, R) } : {}),
    route: partitionRoute(C),
    sheets,
    ...(rolls.length > 0 ? { rolls } : {}),
    jobNotes,
    ...(floorNotes.length > 0 ? { floorNotes } : {}),
    // Separately: the item's blank is one of the long pieces, and a partition takes that many.
    ...(!together && first && !g.cell.pad ? { piecesPerUnit: first.ppu } : {}),
    ...(second ? { second: { ...blankOf(second, "short"), piecesPerUnit: second.ppu } } : {}),
    ...(g.cell.pad ? {} : { partition }),
    ...(perPallet > 0 ? { palletQty: perPallet } : {}),
    ...(pallet !== null ? { bundleQty: pallet.facts.bundleQty } : {}),
    joint: "none",
    closure: "none",
    ...(stock && I.sheet.stockW > 0 && I.sheet.stockL > 0
      ? { stockSheet: { w: I.sheet.stockW, l: I.sheet.stockL } }
      : {}),
  };
};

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
  calc: (inputs, ctx) => calcFull(inputs, ctx, false),
  describe: partitionDescribe,
  toSpec: partitionToSpec,
  defaultRates: defaultPartitionRates,
  rates: partitionRates,
};

/** For the form: geometry, machines and set-ups behind the live hints. */
export const partitionHints = (inputs: PartitionInputs, ctx: QuotingContext) => {
  const C = prepare(inputs, ctx);
  const { g } = C;
  return {
    rates: C.R,
    geometry: g,
    machinesOn: C.on,
    benefits: C.ben,
    doubleWall: C.dw,
    slotterSetups: C.slotN,
    dies: C.dieN,
    /** How it is cut, in words; "" for a quote from before card 121. */
    cuttingText: cuttingTextOf(inputs, g, C.dieN),
    setupTotal: C.setupTotal,
    sheetsPerPartition: C.sheetsPer,
    orderLines: C.lines,
    /** The (first) sheet the board is priced in, short side first; undefined when none is laid out. */
    boardSheet:
      C.fromSheets || C.sheetsUsed
        ? C.lines[0] && shortSideFirst(C.lines[0])
        : boardSheets(g)[0]?.size,
    cellSize: g.cell.pad ? null : partitionCellSize(inputs, g, C.R, ctx),
    layoutText: layText,
    /** Whole partitions on one sheet: the layout in words, null when none fits. */
    setText: g.set !== null && g.set.sets > 0 ? setText(g.set) : null,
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
): QuoteEngine<PartitionInputs> => {
  const otherWay = (inputs: PartitionInputs) => ({ ...inputs, assembly: !inputs.assembly });
  return {
    ...engine,
    otherWay,
    calc: (inputs, ctx) => {
      const result = engine.calc(inputs, ctx);
      const { cell } = partitionGeometry(inputs, partitionRates(ctx));
      if (!inputs.bothWays || cell.pad) return result;
      const other = engine.calc(otherWay(inputs), ctx);
      const label = otherAssemblyLabel(inputs);
      const priceOf = (col: CalcColumn) =>
        other.columns.find((c) => c.key === col.key)?.pricePerPc ?? col.pricePerPc;
      const row: CalcRow = { key: "otherWay", label: `${label}, each`, fmt: "money4" };
      return {
        ...result,
        columns: result.columns.map((c) => ({
          ...c,
          values: { ...c.values, otherWay: priceOf(c) },
        })),
        rows: result.rows.toSpliced(
          result.rows.findIndex((r) => r.key === "orderTotal") + 1,
          0,
          row,
        ),
        otherPrice: {
          label,
          ownLabel: otherAssemblyLabel(otherWay(inputs)),
          addByQty: Object.fromEntries(
            result.columns.map((c) => [String(c.qty), priceOf(c) - c.pricePerPc]),
          ),
        },
      };
    },
  };
};
