import type { BoardSpec } from "../../Quote.ts";
import {
  type BoardResolution,
  CUSTOM_BOARD_TEXT,
  customBoardPart,
  INSERT_CHARGE_TEXT,
  insertChargeOf,
  STOCK_COST_TEXT,
} from "../board.ts";
import {
  breakGp,
  ceil16,
  clone,
  columnLabel,
  dimsText,
  gpByColIfAny,
  inchesText,
  intText,
  mergeRates,
  normalizeColumns,
  num,
  numOr,
  r2,
  r4,
  roundUnitPrice,
} from "../common.ts";
import { readJobPrint } from "../job-print.ts";
import { joinOfSteps } from "../join.ts";
import {
  dieNotSaid,
  isFreeTooling,
  oneTimeCharge,
  oneTimeKind,
  toConfirmIf,
  toolingStatusIf,
} from "../one-time.ts";
import { fitsInRows, overLayout } from "../over-layout.ts";
import { outsideWorkPart, priceExtraLabel } from "../price-extras.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  JobPrint,
  OneTimeCharge,
  OrderSheet,
  OverLayout,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecPieceDraft,
  SpecRouteDraft,
  ToolingStatus,
} from "../types.ts";
import {
  type DieSheet,
  type DieSheetLayout,
  dieGoesOn,
  dieOnSheet,
  dieSheetLayout,
  dieSheetNote,
  dieSheetSummary,
  readDieSheet,
  specDieSize,
} from "./boxes/die-sheet.ts";
import { DIE_CUTTERS } from "./boxes/geometry.ts";
import { coloursLabel, coloursText } from "./boxes/print.ts";
import { BOX_CENTRE, noCentreRate, withEveryMachine } from "./custom-centres.ts";
import { flagIf, isRecord, numOrNull, readUpgrades, recordOf } from "./shared.ts";

/**
 * Custom (free-form) quote: rl-erp's round-1 costing engine (`legacy/js/calc.js`) and the custom
 * quote editor in `legacy/js/modules/quotes.js` (docs/CONTRACT.md). Inputs and rate rows keep
 * rl-erp's field names (`board[]`, `ops[]`, `extras[]`, `tooling[]`, `freight`, `wastePct`,
 * `marginPct`, `overheadPct`; work centres `ratePerHr`, `crew`, `defaultSetupMin`, ...).
 *
 * Costing model (CAD), per quantity column:
 *  Board     each line: sheets = ⌈qty × piecesPerUnit ÷ outs × (1 + waste %)⌉.
 *            Cost per sheet, first match wins:
 *              1. `costPerSheet` typed on the line;
 *              2. the line's board (`BoardSpec`): `msfOverride` if typed, else the price books
 *                 (`ctx.board.resolve`, the line's own MSF picks the tier) × the sheet's sq ft ÷ 1000.
 *                 This replaces rl-erp's stocked sheet item scaled by area: the books price per MSF,
 *                 so any sheet size is priced at its grade's $/MSF. A book's per-order set-up charge
 *                 is added to the line once per order, as on the box types.
 *  Labour    Σ ops (setupMin ÷ 60 + units ÷ runPerHr) × the work centre's ratePerHr. The rate is
 *            burdened for the centre's standard crew; an op's `crew` scales it by crew ÷ standard crew.
 *            Units are sheets (all board lines, or the line `boardIdx`) or finished units.
 *  Overhead  overheadPct (the quote's, else settings.overheadPct) × labour.
 *  Extras    per unit × qty or per job; `markup` true → in the margin base, false → passed through at cost.
 *  Tooling   separate → its own one-time charge (not in cost or price); amortize → in the price at cost;
 *            absorb → in the cost only (lowers the real margin).
 *  Freight   separate → its own charge; include → in the price at cost.
 *  Price     (board + labour + overhead + marked-up extras) ÷ (1 − margin) + pass-throughs; the unit
 *            price is rounded (3 dp); the minimum order charge (rate table)
 *            lifts the total. Margin shown is the real margin: (price − total cost) ÷ price.
 */

/** One sheet the job is cut from (rl-erp `quote.board[]`). */
export interface CustomBoardLine {
  /** What it is for: "Box", "Insert", "Header / riser". */
  readonly desc: string;
  /** Inches, the sheet as ordered. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** Pieces per sheet. */
  readonly outs: number;
  /** Pieces of this sheet in one finished unit. */
  readonly piecesPerUnit: number;
  /** CAD per sheet typed on the quote; null = price from the board. */
  readonly costPerSheet: number | null;
  /** The board, priced from the books (rl-erp's stocked sheet item); null = typed $/sheet only. */
  readonly board: BoardSpec | null;
  /** CAD per MSF typed instead of the books (or when the books cannot price the board). */
  readonly msfOverride: number | null;
  /** The sheet was chosen from stock; absent once its size is typed. */
  readonly stock?: true;
  /**
   * The die the quote's blank is cut with: its number out, finished size and trim, which set the
   * line's outs and, unless it is a stock sheet, its sheet size. The first line of a die-cut quote
   * only; left out when the sheet and outs are typed.
   */
  readonly dieSheet?: DieSheet;
}

/** One step of the job (rl-erp `quote.ops[]`). */
export interface CustomOp {
  /** Key of a work centre in the rate table, or of another machine (`custom-centres.ts`). */
  readonly workcenterId: string;
  readonly desc: string;
  readonly setupMin: number;
  /** Units (see `basis`) per hour. */
  readonly runPerHr: number;
  readonly basis: "sheets" | "units";
  /** Sheets basis only: count one board line (index) instead of all of them. */
  readonly boardIdx: number | null;
  /** People on it when not the work centre's standard crew; null = standard. */
  readonly crew: number | null;
}

export interface CustomExtra {
  readonly desc: string;
  /** CAD. */
  readonly cost: number;
  readonly per: "unit" | "job";
  /** True: the margin applies to it; false: passed through at cost. */
  readonly markup: boolean;
}

export interface CustomTooling {
  readonly desc: string;
  readonly cost: number;
  readonly billing: "separate" | "amortize" | "absorb";
  /** Billed separately, at a cost still to be confirmed. */
  readonly toConfirm?: true;
  /** On file or the customer's own: nothing to charge, however it is billed. */
  readonly status?: ToolingStatus;
}

export interface CustomInputs extends BaseInputs {
  /** RSC, HSC, FOL, Tray, Die-cut, Pad, Partition, Display, Insert, Custom. */
  readonly style: string;
  /** Inside dimensions, inches (0 = not given). */
  readonly dims: { readonly L: number; readonly W: number; readonly D: number };
  /** The blank chosen with "Suggest blank", inches. */
  readonly blank: { readonly w: number; readonly l: number } | null;
  /** Said on the customer's copy and the item; its cost is in the operations, extras and tooling. */
  readonly print?: JobPrint;
  /** The number of the cutting die it runs on, new or existing. */
  readonly dieRef?: string;
  /**
   * Hand holes only recorded for the item, on a quote saved when cutting them was one of the
   * operations. Ticked now, they are priced as on every type (`rateExtras`).
   */
  readonly handHoles?: true;
  readonly board: ReadonlyArray<CustomBoardLine>;
  readonly ops: ReadonlyArray<CustomOp>;
  readonly extras: ReadonlyArray<CustomExtra>;
  readonly tooling: ReadonlyArray<CustomTooling>;
  /** CAD per order. */
  readonly freight: { readonly cost: number; readonly billing: "separate" | "include" };
  /** null = the rate table's default. */
  readonly wastePct: number | null;
  readonly marginPct: number | null;
  /** null = settings.overheadPct. */
  readonly overheadPct: number | null;
}

/** A costing centre (rl-erp `workcenters`). */
export interface CustomWorkCentre {
  readonly key: string;
  readonly name: string;
  readonly kind: "machine" | "manual" | "outside";
  /** Burdened labour + machine CAD per hour, for the standard crew. */
  readonly ratePerHr: number;
  /** Standard crew the rate is for. */
  readonly crew: number;
  readonly defaultSetupMin: number;
  readonly defaultRunPerHr: number;
  /** What it counts: sheets → new ops count sheets. */
  readonly unitLabel: "sheets" | "pcs" | "boxes";
  readonly active: boolean;
  /** RL One machine a won quote's route step lands on. */
  readonly machineCode: string | null;
  /**
   * The outside process a supplier does this work with (`kind` "outside"): a won quote's step
   * is then outwork, on the machine named above. Null when none is set.
   */
  readonly outsideProcessCode?: string | null;
}

export interface CustomRates {
  readonly defaultMarginPct: number;
  /** Board waste %, added to sheets. */
  readonly defaultWastePct: number;
  /** CAD; a quote's total is never under it (0 = none). */
  readonly minOrderCharge: number;
  /** Quantity breaks a new quote starts with. */
  readonly columns: ReadonlyArray<number>;
  readonly workcenters: ReadonlyArray<CustomWorkCentre>;
}

const wc = (
  key: string,
  name: string,
  kind: CustomWorkCentre["kind"],
  ratePerHr: number,
  crew: number,
  defaultSetupMin: number,
  defaultRunPerHr: number,
  unitLabel: CustomWorkCentre["unitLabel"],
): CustomWorkCentre => ({
  key,
  name,
  kind,
  ratePerHr,
  crew,
  defaultSetupMin,
  defaultRunPerHr,
  unitLabel,
  active: true,
  machineCode: null,
});

/**
 * PLACEHOLDER rates: made-up round numbers so a new quote prices. The owner's real work-centre
 * rates are entered on the Quoting rates screen (or imported from rl-erp, keys match).
 */
export const CUSTOM_DEFAULT_RATES: CustomRates = {
  defaultMarginPct: 25,
  defaultWastePct: 5,
  minOrderCharge: 100,
  columns: [250, 500, 1000, 2500],
  workcenters: [
    wc("wc_cnc", "CNC cutting table", "machine", 100, 1, 15, 20, "sheets"),
    wc("wc_laser", "Laser", "machine", 100, 1, 10, 30, "pcs"),
    wc("wc_flatbed", "Flatbed die cutter", "machine", 100, 2, 30, 500, "sheets"),
    wc("wc_rotary", "Rotary die cutter", "machine", 100, 2, 30, 1000, "sheets"),
    wc("wc_ffg", "Flexo folder-gluer", "machine", 100, 2, 30, 1000, "sheets"),
    wc("wc_slitter", "Slitter-scorer", "machine", 100, 1, 15, 500, "sheets"),
    wc("wc_stitch", "Stitcher", "machine", 50, 1, 10, 200, "pcs"),
    wc("wc_partition", "Partition assembler", "machine", 50, 2, 20, 500, "pcs"),
    wc("wc_glue", "Glue & tape (manual)", "manual", 50, 1, 5, 100, "pcs"),
    wc("wc_assembly", "Hand assembly / kitting", "manual", 50, 2, 10, 60, "pcs"),
    wc("wc_pack", "Bundle, pallet & wrap", "manual", 50, 1, 5, 500, "pcs"),
  ],
};

export const CUSTOM_STYLES: ReadonlyArray<{
  readonly value: string;
  readonly label: string;
  /** How the customer's copy writes it, when not as its value. */
  readonly words?: string;
}> = [
  { value: "RSC", label: "RSC — regular slotted", words: "Regular slotted container (RSC)" },
  { value: "HSC", label: "HSC — half slotted", words: "Half slotted container (HSC)" },
  { value: "FOL", label: "FOL — full overlap", words: "Full overlap container (FOL)" },
  { value: "Tray", label: "Tray" },
  { value: "Die-cut", label: "Die-cut" },
  { value: "Pad", label: "Pad" },
  { value: "Partition", label: "Partition", words: "Partition set" },
  { value: "Display", label: "Display" },
  { value: "Insert", label: "Insert" },
  { value: "Custom", label: "Custom" },
];

/** One-click steps: [work centre key, what]. */
export const CUSTOM_QUICK_OPS: ReadonlyArray<readonly [string, string]> = [
  ["wc_cnc", "CNC cut"],
  ["wc_laser", "Laser cut / etch"],
  ["wc_flatbed", "Die cut (flatbed)"],
  ["wc_rotary", "Rotary die cut"],
  ["wc_ffg", "Print, fold & glue"],
  ["wc_slitter", "Slit & score"],
  ["wc_stitch", "Stitch"],
  ["wc_partition", "Partition assembly"],
  ["wc_glue", "Glue & tape"],
  ["wc_assembly", "Hand assembly"],
  ["wc_pack", "Bundle & pallet"],
];

/** Typical routings to start from: [what, its quick steps]. */
const STARTERS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["RSC on folder-gluer", ["wc_ffg", "wc_pack"]],
  ["Die-cut box", ["wc_flatbed", "wc_glue", "wc_pack"]],
  ["Display", ["wc_cnc", "wc_assembly", "wc_pack"]],
  ["Partitions", ["wc_slitter", "wc_partition", "wc_pack"]],
  ["CNC short run", ["wc_cnc", "wc_glue", "wc_pack"]],
];

/** A labour + overhead share of cost at or above this flags a labour-heavy job. */
const LABOUR_HEAVY_PCT = 40;

export const newCustomBoardLine = (desc = ""): CustomBoardLine => ({
  desc,
  sheetW: 0,
  sheetL: 0,
  outs: 1,
  piecesPerUnit: desc === "Partitions" ? 2 : 1,
  costPerSheet: null,
  board: null,
  msfOverride: null,
});

const centreOf = (rates: CustomRates, key: string): CustomWorkCentre | undefined =>
  rates.workcenters.find((w) => w.key === key);

/** A new op on a work centre, with its default set-up, speed and counting basis. */
export const newCustomOp = (rates: CustomRates, workcenterId: string, desc?: string): CustomOp => {
  const w = centreOf(rates, workcenterId);
  return {
    workcenterId,
    desc: desc ?? w?.name ?? "",
    setupMin: w?.defaultSetupMin ?? 0,
    runPerHr: w?.defaultRunPerHr ?? 0,
    basis: w?.unitLabel === "sheets" ? "sheets" : "units",
    boardIdx: null,
    crew: null,
  };
};

/**
 * What does a ready-made step's work once its own work centre is switched off: the Boxes rates'
 * machines (RL prints and glues on two), or the machine in Setup named for it. A step nothing does
 * any more has none.
 */
const STAND_INS: Readonly<
  Record<string, ReadonlyArray<{ readonly at: string | RegExp; readonly label?: string }>>
> = {
  wc_ffg: [
    { at: "box:jumboprint", label: "Print & slot" },
    { at: "box:gluing", label: "Glue" },
  ],
  wc_stitch: [{ at: "box:stapling" }],
  wc_glue: [{ at: "box:gluing" }],
  wc_assembly: [{ at: /\blabour only\b/i }],
  wc_pack: [{ at: /palleti[sz]e/i }],
};

/**
 * A ready-made step on work centres that are switched on, so it does not start on one nobody uses
 * and leave converting to ask for its machine. Empty when nothing does that work any more.
 */
export const readyMadeSteps = (
  rates: CustomRates,
  workcenterId: string,
  label: string,
): ReadonlyArray<CustomOp> => {
  const live = rates.workcenters.filter((w) => w.active);
  if (live.some((w) => w.key === workcenterId)) return [newCustomOp(rates, workcenterId, label)];
  const found = (STAND_INS[workcenterId] ?? []).map(({ at, label: own }) => {
    const w = live.find((x) => (typeof at === "string" ? x.key === at : at.test(x.name)));
    return w ? newCustomOp(rates, w.key, own ?? label) : null;
  });
  return found.every((op) => op !== null) ? found : [];
};

/** The typical routings that can be made on work centres switched on: the first step at least. */
export const readyMadeRoutings = (
  rates: CustomRates,
): ReadonlyArray<{ readonly label: string; readonly ops: ReadonlyArray<CustomOp> }> =>
  STARTERS.flatMap(([label, keys]) => {
    const steps = CUSTOM_QUICK_OPS;
    const ops = keys.map((key) =>
      readyMadeSteps(rates, key, steps.find(([centre]) => centre === key)?.[1] ?? ""),
    );
    return ops[0]?.length ? [{ label, ops: ops.flat() }] : [];
  });

/** Approximate board caliper / score allowance per flute, inches. */
const FLUTE_ALLOW: Readonly<Record<string, number>> = {
  E: 0.0625,
  F: 0.0625,
  B: 0.125,
  C: 0.1875,
  A: 0.25,
  EB: 0.1875,
  BE: 0.1875,
  BC: 0.3125,
  CB: 0.3125,
};
/** Whether a blank suggestion has the flute's own allowance (else it takes C's). */
export const customFluteListed = (flute: string): boolean =>
  FLUTE_ALLOW[flute.toUpperCase()] !== undefined;
const GLUE_FLAP = 1.375;
export const CUSTOM_BLANK_STYLES: ReadonlyArray<string> = ["RSC", "HSC", "FOL", "Tray"];

/**
 * Suggested blank {w, l} (to the next 1/16") from inside dims for RSC / HSC / FOL / Tray;
 * null for other styles (draw them in ArtiosCAD). l runs around the box, w flap to flap.
 */
export const customSuggestBlank = (
  style: string,
  dims: { readonly L: number; readonly W: number; readonly D: number },
  flute: string | null,
): { readonly w: number; readonly l: number } | null => {
  const L = num(dims.L);
  const W = num(dims.W);
  const D = num(dims.D);
  if (!(L > 0 && W > 0 && D > 0)) return null;
  const a = FLUTE_ALLOW[String(flute || "C").toUpperCase()] ?? (FLUTE_ALLOW.C as number);
  const around = 2 * L + 2 * W + GLUE_FLAP + 2 * a;
  const sizes: Readonly<Record<string, readonly [w: number, l: number]>> = {
    RSC: [D + W + 2 * a, around],
    HSC: [D + W / 2 + 1.5 * a, around],
    FOL: [D + 2 * W + 2 * a, around],
    TRAY: [W + 2 * D + 2 * a, L + 2 * D + 2 * a],
  };
  const size = sizes[style.toUpperCase()];
  return size ? { w: ceil16(size[0]), l: ceil16(size[1]) } : null;
};

/** Blanks that fit on a sheet, either way round (simple grid). */
export const customOutsOnSheet = (
  blank: { readonly w: number; readonly l: number } | null,
  sheetW: number,
  sheetL: number,
): number => {
  if (!blank || !(blank.w > 0) || !(blank.l > 0)) return 0;
  const a = Math.floor(sheetW / blank.w) * Math.floor(sheetL / blank.l);
  const b = Math.floor(sheetW / blank.l) * Math.floor(sheetL / blank.w);
  return Math.max(a, b);
};

const str = (v: unknown, d = ""): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : d;
const rowsIn = <T>(v: unknown, read: (row: Record<string, unknown>) => T): ReadonlyArray<T> =>
  Array.isArray(v) ? v.map((row) => read(recordOf(row))) : [];

const normalizeBoardSpec = (v: unknown): BoardSpec | null => {
  if (!isRecord(v)) return null;
  const wall = v.wall === "DW" ? "DW" : "SW";
  const { custom: _custom, ...stored } = clone(v);
  return {
    ...stored,
    wall,
    flute: typeof v.flute === "string" ? v.flute : null,
    grade: str(v.grade, wall === "SW" ? "ECT32" : "ECT48"),
    liner: v.liner === "white" || v.liner === "coated" ? v.liner : "kraft",
    upgrades: readUpgrades(v.upgrades),
    supplier: str(v.supplier, "auto") || "auto",
    ...customBoardPart(v),
  } as BoardSpec;
};

/** A quote that names its die, new or existing, is die cut, whatever its style is called. */
export const customDieCut = (I: Pick<CustomInputs, "style" | "dieRef">): boolean =>
  I.style === "Die-cut" || !!I.dieRef;

type DieInputs = Pick<CustomInputs, "style" | "dieRef" | "blank" | "board">;

/** The die the first line is cut with, on its sheet; null when it has none. */
export const customDieLayout = (I: DieInputs): DieSheetLayout | null => {
  const line = I.board[0];
  if (!line?.dieSheet || !I.blank || !customDieCut(I)) return null;
  const lay = dieSheetLayout(line.dieSheet, I.blank);
  return line.stock ? dieOnSheet(lay, line.sheetW, line.sheetL) : lay;
};

/** The first line's sheet and outs, as its die sets them. */
export const withCustomDie = <I extends DieInputs>(I: I): I => {
  const lay = customDieLayout(I);
  const [line, ...rest] = I.board;
  if (!lay || !line) return I;
  return {
    ...I,
    board: [{ ...line, sheetW: lay.sheetW, sheetL: lay.sheetL, outs: lay.out }, ...rest],
  };
};

/** The outs typed on the first line above what its sheet gives of the quote's blank. */
export const customOverLayout = (I: CustomInputs): ReadonlyArray<OverLayout> => {
  const line = I.board[0];
  if (!line || !I.blank) return [];
  const die = customDieLayout(I);
  // A die that goes on its sheet cuts what it says: its pieces may nest.
  if (die && dieGoesOn(die, die.sheetW, die.sheetL)) return [];
  const { sheetW, sheetL } = die ?? line;
  const fits = fitsInRows(I.blank, { w: sheetW, l: sheetL });
  return overLayout("board.0", "blanks", die?.out ?? line.outs, fits);
};

const normalizeLine = (o: Record<string, unknown>): CustomBoardLine => {
  const dieSheet = readDieSheet(o.dieSheet);
  return {
    desc: str(o.desc),
    sheetW: Math.max(0, num(o.sheetW)),
    sheetL: Math.max(0, num(o.sheetL)),
    outs: numOr(o.outs, 1),
    // rl-erp: blank pieces per unit = 1
    piecesPerUnit: numOr(o.piecesPerUnit, 1),
    costPerSheet: numOrNull(o.costPerSheet),
    board: normalizeBoardSpec(o.board),
    msfOverride: numOrNull(o.msfOverride),
    ...flagIf(o, "stock"),
    ...(dieSheet ? { dieSheet } : {}),
  };
};

const normalizeOp = (o: Record<string, unknown>): CustomOp => {
  const idx = numOrNull(o.boardIdx);
  return {
    workcenterId: str(o.workcenterId),
    desc: str(o.desc),
    setupMin: num(o.setupMin),
    runPerHr: num(o.runPerHr),
    basis: o.basis === "sheets" ? "sheets" : "units",
    boardIdx: o.basis === "sheets" && idx !== null && idx >= 0 ? Math.floor(idx) : null,
    crew: numOrNull(o.crew),
  };
};

const normalizeExtra = (o: Record<string, unknown>): CustomExtra => ({
  desc: str(o.desc),
  cost: num(o.cost),
  per: o.per === "job" ? "job" : "unit",
  markup: o.markup !== false,
});

const normalizeTooling = (o: Record<string, unknown>): CustomTooling => ({
  desc: str(o.desc),
  cost: num(o.cost),
  billing: o.billing === "amortize" || o.billing === "absorb" ? o.billing : "separate",
  ...toConfirmIf(o.toConfirm),
  ...toolingStatusIf(o.status),
});

export type CustomCostSource = "override" | "book" | "manual" | "board" | "stock" | "none";

export const CUSTOM_COST_SOURCE_TEXT: Readonly<Record<CustomCostSource, string>> = {
  override: "your price",
  book: "price book, to size",
  manual: "your $/MSF, to size",
  board: `${CUSTOM_BOARD_TEXT}, to size`,
  stock: STOCK_COST_TEXT,
  none: "no price yet",
};

const sqftOf = (ln: CustomBoardLine) => (num(ln.sheetW) * num(ln.sheetL)) / 144;
const hasSize = (ln: CustomBoardLine) => ln.sheetW > 0 && ln.sheetL > 0;
const outsOf = (ln: CustomBoardLine) => (ln.outs > 0 ? ln.outs : 1);

/** Sheets for `qty` units: ⌈qty × pieces ÷ outs × (1 + waste %)⌉. */
const sheetsFor = (ln: CustomBoardLine, qty: number, wastePct: number): number =>
  qty > 0 && ln.piecesPerUnit > 0
    ? Math.ceil(((qty * ln.piecesPerUnit) / outsOf(ln)) * (1 + wastePct / 100) - 1e-9)
    : 0;

interface LineCost {
  readonly costPerSheet: number;
  readonly source: CustomCostSource;
  /** CAD per MSF used (book or typed), when priced by area. */
  readonly perMSF: number | null;
  /** Per-order board set-up, CAD (price books only). */
  readonly setup: number;
  readonly resolution: BoardResolution | null;
}

/** Cost per sheet (CAD) of one board line for an order of `msf` of it. */
const lineSheetCost = (line: CustomBoardLine, ctx: QuotingContext, msf: number): LineCost => {
  const unpriced = {
    costPerSheet: 0,
    source: "none",
    perMSF: null,
    setup: 0,
    resolution: null,
  } as const;
  const byArea = (perMSF: number, source: CustomCostSource): LineCost => ({
    ...unpriced,
    costPerSheet: (perMSF * sqftOf(line)) / 1000,
    source,
    perMSF,
  });
  const { board, costPerSheet, msfOverride } = line;
  // A board typed on the quote carries its own price, whatever was typed before it.
  if (board?.custom) {
    const resolution = ctx.board.resolve(board, msf);
    const source = resolution.stockPartNo ? "stock" : "board";
    return { ...byArea(resolution.perMSFCAD, source), resolution };
  }
  if (costPerSheet !== null && costPerSheet > 0) {
    return { ...unpriced, costPerSheet, source: "override" };
  }
  if (msfOverride !== null && msfOverride > 0) return byArea(msfOverride, "manual");
  if (!board) return unpriced;
  // The books' size adders go by the sheet's width, its shorter side.
  const [sheetW, sheetL] = [Math.min(line.sheetW, line.sheetL), Math.max(line.sheetW, line.sheetL)];
  const resolution = ctx.board.resolve(hasSize(line) ? { ...board, sheetW, sheetL } : board, msf);
  return resolution.ok && resolution.perMSFCAD > 0
    ? {
        ...byArea(resolution.perMSFCAD, "book"),
        setup: Math.max(0, num(resolution.setupCharge)),
        resolution,
      }
    : { ...unpriced, resolution };
};

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);

const standardCrew = (w: CustomWorkCentre | undefined) => (w?.crew ?? 0) || 1;
const crewOf = (op: CustomOp, w: CustomWorkCentre | undefined) =>
  op.crew !== null && op.crew > 0 ? op.crew : standardCrew(w);

const effective = (I: CustomInputs, R: CustomRates, ctx: QuotingContext) => ({
  wastePct: Math.max(0, I.wastePct ?? R.defaultWastePct),
  // A margin below 0 would price under cost (the box engines clamp the same way).
  marginPct: Math.max(0, Math.min(95, I.marginPct ?? R.defaultMarginPct)),
  overheadPct: Math.max(0, I.overheadPct ?? ctx.settings.overheadPct),
});

/** One quantity break (calc.js `quoteOne`). */
const customBreak = (I: CustomInputs, R: CustomRates, ctx: QuotingContext, qtyIn: number) => {
  const qty = num(qtyIn);
  const eff = effective(I, R, ctx);
  const gpPct = Math.max(0, Math.min(95, breakGp(I.gpByCol, `q${qty}`, eff.marginPct)));
  const margin = gpPct / 100;

  const lines = I.board.map((ln) => {
    const sheets = sheetsFor(ln, qty, eff.wastePct);
    const sqft = sheets * sqftOf(ln);
    const c = lineSheetCost(ln, ctx, sqft / 1000);
    const setup = sheets > 0 ? c.setup : 0;
    return {
      ...c,
      sheets,
      setup,
      /** The supplier's insert charge on this line, CAD; not in `cost`. */
      insert: c.source === "book" ? insertChargeOf(c.resolution, sheets * c.costPerSheet) : 0,
      cost: sheets * c.costPerSheet + setup,
      sqft,
    };
  });
  const sheets = sum(lines.map((l) => l.sheets));
  const boardCost = sum(lines.map((l) => l.cost));
  const insertCost = sum(lines.map((l) => l.insert));
  const sqft = sum(lines.map((l) => l.sqft));

  const ops = I.ops.map((op) => {
    const w = centreOf(R, op.workcenterId);
    // A line the op names that is not there counts every line.
    const opSheets = (op.boardIdx === null ? undefined : lines[op.boardIdx]?.sheets) ?? sheets;
    const units = op.basis === "sheets" ? opSheets : qty;
    const hrs = op.setupMin / 60 + (op.runPerHr > 0 ? units / op.runPerHr : 0);
    const crew = crewOf(op, w);
    const factor = crew / standardCrew(w);
    const ratePerHr = w?.ratePerHr ?? 0;
    // hrs × rate × factor, in rl-erp's order (floating point can move a cent otherwise)
    return { hrs, crewHrs: hrs * crew, rate: ratePerHr * factor, cost: hrs * ratePerHr * factor };
  });
  const labourHrs = sum(ops.map((o) => o.hrs));
  const labourCost = sum(ops.map((o) => o.cost));
  const overheadCost = (labourCost * eff.overheadPct) / 100;

  const extras = (markup: boolean) =>
    sum(
      I.extras.filter((x) => x.markup === markup).map((x) => x.cost * (x.per === "job" ? 1 : qty)),
    );
  const extrasMarkup = extras(true);
  const extrasPass = extras(false);

  const tooling = (billing: CustomTooling["billing"]) =>
    sum(
      I.tooling
        .filter((t) => t.billing === billing && !isFreeTooling(t.status))
        .map((t) => (billing === "separate" && t.toConfirm ? 0 : t.cost)),
    );
  const toolAmort = tooling("amortize");
  const toolingCost = toolAmort + tooling("absorb");

  const [freightCost, freightSeparate] =
    I.freight.billing === "include" ? [I.freight.cost, 0] : [0, I.freight.cost];
  const separate = r2(tooling("separate")) + r2(freightSeparate);

  const ownCost = boardCost + insertCost + labourCost + overheadCost;
  const totalCost = ownCost + (extrasMarkup + extrasPass) + toolingCost + freightCost;
  const passThrough = extrasPass + toolAmort + freightCost;

  // The minimum order charge is on the finished price, extras and all (`withOrderMinimum`).
  const unitPrice =
    qty > 0 ? roundUnitPrice(((ownCost + extrasMarkup) / (1 - margin) + passThrough) / qty) : 0;
  const price = r2(unitPrice * qty);

  return {
    qty,
    gpPct,
    /** The rows' values (`ROWS`). */
    figures: {
      sheets,
      sqft: r2(sqft),
      labourHrs: r2(labourHrs),
      crewHrs: r2(sum(ops.map((o) => o.crewHrs))),
      boardCost: r2(boardCost),
      ...(r2(insertCost) > 0 ? { insertCharge: r2(insertCost) } : {}),
      labourCost: r2(labourCost),
      overheadCost: r2(overheadCost),
      extrasCost: r2(extrasMarkup + extrasPass),
      toolingCost: r2(toolingCost),
      freightCost: r2(freightCost),
      totalCost: r2(totalCost),
      unitCost: qty > 0 ? r4(totalCost / qty) : 0,
      labourSharePct: totalCost > 0 ? r2(((labourCost + overheadCost) / totalCost) * 100) : 0,
      unitPrice,
      marginPct: price > 0 ? r2(((price - totalCost) / price) * 100) : 0,
      price,
      separate: separate > 0 ? r2(separate) : null,
    },
    lines: lines.map((l) => ({ ...l, costPerSheet: r4(l.costPerSheet), cost: r2(l.cost) })),
    ops: ops.map((o) => ({
      hrs: r4(o.hrs),
      crewHrs: r4(o.crewHrs),
      rate: r2(o.rate),
      cost: r2(o.cost),
    })),
  };
};
type CustomBreak = ReturnType<typeof customBreak>;

const ROWS: ReadonlyArray<CalcRow> = [
  { key: "sheets", label: "Sheets incl. waste", fmt: "int", section: "Quantities" },
  { key: "sqft", label: "Board sq ft", fmt: "int" },
  { key: "labourHrs", label: "Labour hours", fmt: "num" },
  { key: "crewHrs", label: "Person-hours", fmt: "num", hint: "Hours × crew on each step" },
  { key: "boardCost", label: "Board", fmt: "money", section: "Cost" },
  { key: "labourCost", label: "Labour & machine", fmt: "money" },
  { key: "overheadCost", label: "Overhead", fmt: "money" },
  { key: "extrasCost", label: "Extras", fmt: "money" },
  { key: "toolingCost", label: "Tooling in price", fmt: "money" },
  { key: "freightCost", label: "Freight in price", fmt: "money" },
  { key: "totalCost", label: "Total cost", fmt: "money", strong: true },
  { key: "unitCost", label: "Cost per unit", fmt: "money4" },
  {
    key: "labourSharePct",
    label: "Labour share",
    fmt: "pct",
    hint: `Labour and overhead as a share of cost; ${LABOUR_HEAVY_PCT}% or more is labour-heavy`,
  },
  { key: "unitPrice", label: "Unit price", fmt: "money4", strong: true, section: "Price" },
  { key: "marginPct", label: "Margin", fmt: "pct" },
  { key: "price", label: "Total price", fmt: "money", strong: true },
  { key: "separate", label: "Billed separately", fmt: "money" },
];

/** The rows, with the insert charge under the board when a line has one. */
const rowsOf = (columns: ReadonlyArray<CalcColumn>): ReadonlyArray<CalcRow> =>
  columns.some((c) => c.values.insertCharge)
    ? ROWS.flatMap((r) =>
        r.key === "boardCost"
          ? [r, { key: "insertCharge", label: INSERT_CHARGE_TEXT, fmt: "money" as const }]
          : [r],
      )
    : ROWS;

const lineName = (ln: CustomBoardLine, i: number) => ln.desc || `Board line ${i + 1}`;
const sheetSizeText = (ln: CustomBoardLine) => dimsText(ln.sheetW, ln.sheetL);
/** Why the books gave a line's board no price. */
const noPriceReason = (res: BoardResolution | null | undefined, fallback: string) =>
  res?.ok ? "the price book gives $0/MSF" : (res?.reason ?? fallback);

/**
 * A break whose board line has no cost (no book prices it, no $/MSF or $/sheet typed, or no
 * sheet size to price by area) is unpriced (`CalcColumn.unpriced`).
 */
const unpricedOf = (I: CustomInputs, b: CustomBreak): { readonly unpriced?: string } => {
  if (!(b.qty > 0)) return {};
  for (const [i, ln] of I.board.entries()) {
    const l = b.lines[i];
    if (!l || l.source === "override") continue;
    if (l.source === "none") {
      const why = ln.board
        ? noPriceReason(l.resolution, "no price book prices it")
        : "no board picked";
      return { unpriced: `${lineName(ln, i)}: ${why}` };
    }
    if (!hasSize(ln)) return { unpriced: `${lineName(ln, i)}: no sheet size` };
  }
  return {};
};

const boardLabelOf = (ln: CustomBoardLine, ctx: QuotingContext) =>
  ln.board ? ctx.board.label(ln.board) : "";

const orderSheetsFor = (
  I: CustomInputs,
  b: CustomBreak,
  ctx: QuotingContext,
  wastePct: number,
): ReadonlyArray<OrderSheet> =>
  I.board.flatMap((ln, i) => {
    const l = b.lines[i];
    if (!l || !hasSize(ln) || l.sheets <= 0) return [];
    return [
      {
        key: `line${i}`,
        label: lineName(ln, i),
        sheetW: ln.sheetW,
        sheetL: ln.sheetL,
        up: outsOf(ln),
        piecesPerUnit: ln.piecesPerUnit,
        oversPct: wastePct,
        sheetsNet: sheetsFor(ln, b.qty, 0),
        sheets: l.sheets,
        msf: l.sqft / 1000,
        boardLabel: boardLabelOf(ln, ctx) || ln.desc,
        yieldPct: null,
      },
    ];
  });

/** Column values: the rows, plus per-line / per-op details the form shows as live hints. */
const columnValues = (b: CustomBreak): Record<string, number | string | null> => {
  const v: Record<string, number | string | null> = { ...b.figures };
  b.lines.forEach((l, i) => {
    v[`board.${i}.sheets`] = l.sheets;
    v[`board.${i}.cost`] = l.cost;
    v[`board.${i}.costPerSheet`] = l.costPerSheet;
    v[`board.${i}.perMSF`] = l.perMSF === null ? null : r2(l.perMSF);
    v[`board.${i}.setup`] = r2(l.setup);
    v[`board.${i}.source`] = l.source;
    v[`board.${i}.label`] = l.resolution?.ok ? l.resolution.label : null;
  });
  b.ops.forEach((o, i) => {
    for (const [key, value] of Object.entries(o)) v[`ops.${i}.${key}`] = value;
  });
  return v;
};

const calc = (I: CustomInputs, ctx: QuotingContext): CalcResult => {
  const R = customRatesInUse(ctx);
  const eff = effective(I, R, ctx);
  const warnings: Array<string> = [];
  const warn = (name: string, text: string) => warnings.push(`${name}: ${text}`);
  // In the order typed (as rl-erp).
  const qtys = new Set(I.columns.values.map(num).filter((x) => x > 0));
  const breaks = [...qtys].map((q) => customBreak(I, R, ctx, q));

  const columns: Array<CalcColumn> = breaks.map((b) => {
    const { sqft, unitCost, unitPrice, price, marginPct, labourHrs } = b.figures;
    return {
      key: `q${b.qty}`,
      label: columnLabel("qty", b.qty),
      qty: b.qty,
      sqft,
      msf: r4(sqft / 1000),
      costPerPc: unitCost,
      pricePerPc: unitPrice,
      total: price,
      marginPct,
      gpPct: b.gpPct,
      labourHrs,
      values: columnValues(b),
      orderSheets: orderSheetsFor(I, b, ctx, eff.wastePct),
      ...unpricedOf(I, b),
    };
  });

  if (![I.board, I.ops, I.extras, I.priceExtras, I.rateExtras].some((list) => list?.length)) {
    warnings.push("Add a board line, an operation or an extra to price this quote.");
  }
  const top = breaks.reduce<CustomBreak | null>((a, b) => (!a || b.qty > a.qty ? b : a), null);
  I.board.forEach((ln, i) => {
    const name = lineName(ln, i);
    if (!ln.board?.custom && num(ln.costPerSheet) > 0) return;
    if (!hasSize(ln)) {
      warn(name, "enter the sheet size, or type a $/sheet.");
      return;
    }
    if (!ln.board?.custom && num(ln.msfOverride) > 0) return;
    if (!ln.board) {
      warn(name, "no price yet. Pick a board or type a $/sheet.");
      return;
    }
    const res = top?.lines[i]?.resolution;
    if (res && !(res.ok && res.perMSFCAD > 0)) {
      const why = noPriceReason(res, "not found");
      warn(name, `no board price (${why}). Type a $/MSF or $/sheet.`);
    }
    for (const w of res?.warnings ?? []) warn(name, w);
  });
  I.ops.forEach((op, i) => {
    const name = op.desc || `Operation ${i + 1}`;
    const w = centreOf(R, op.workcenterId);
    if (!op.workcenterId) warn(name, "pick a work centre.");
    else if (!w) warn(name, `work centre "${op.workcenterId}" is not in the rate table.`);
    const unrated = w ? noCentreRate(w) : null;
    if (unrated !== null) warn(name, unrated);
    if (w && !(op.runPerHr > 0) && !(w.defaultRunPerHr > 0)) {
      warn(
        name,
        `${w.name} has no speed yet, so only its set-up is counted. Type how many it runs an hour.`,
      );
    }
    if (w?.kind === "outside" && !w.outsideProcessCode) {
      warn(
        name,
        `${w.name} is outside work with no outside process, so a won quote's step is made here. Set its process on Quoting rates.`,
      );
    } else if (w?.kind === "outside" && !w.machineCode) {
      warn(
        name,
        `${w.name} has an outside process but no RL One machine, so a won quote's route leaves the step off. Set its machine on Quoting rates.`,
      );
    }
    if (op.basis === "sheets" && !I.board.length) {
      warn(name, "counted per sheet, but the quote has no board lines.");
    }
  });
  const heavy = breaks.find((b) => b.figures.labourSharePct >= LABOUR_HEAVY_PCT);
  if (heavy) {
    const { labourSharePct, labourHrs } = heavy.figures;
    warnings.push(
      `Labour-heavy job: labour and overhead are ${Math.round(labourSharePct)}% of cost at ${intText(heavy.qty)} (${labourHrs.toFixed(1)} h). The run rates matter more than the board price; check them with the floor.`,
    );
  }

  const oneTime: Array<OneTimeCharge> = I.tooling.flatMap((t, i) =>
    t.billing === "separate"
      ? oneTimeCharge(
          { key: `tooling${i}`, label: t.desc || "Tooling", kind: oneTimeKind(t.desc) },
          r2(t.cost),
          t.toConfirm,
          t.status,
        )
      : [],
  );
  if (I.freight.billing === "separate" && I.freight.cost > 0) {
    oneTime.push({
      key: "freight",
      label: "Freight, per delivery",
      amount: r2(I.freight.cost),
      kind: "freight",
    });
  }

  const summary: Array<{ label: string; value: string }> = [];
  const say = (label: string, value: string) => summary.push({ label, value });
  if (dimsOf(I)) say("Inside", `${insideText(I)} in`);
  const die = customDieLayout(I);
  if (die) {
    summary.push(...dieSheetSummary(die));
    if (die.sheetW > 0 && (die.finishedW > die.sheetW || die.finishedL > die.sheetL))
      warnings.push("The die's finished size is bigger than the sheet it is cut from.");
  }
  if (needsDie(I) && !saysDie(I)) {
    warnings.push(
      dieNotSaid(
        "",
        "add it under Tooling with its cost, To be confirmed or On file, or type its die number",
      ),
    );
  }
  if (I.blank) say("Blank", `${dimsText(I.blank.w, I.blank.l)} in`);
  say(
    "Margin · waste · overhead",
    `${eff.marginPct}% · ${eff.wastePct}% · ${eff.overheadPct}% on labour`,
  );
  I.board.forEach((ln, i) => {
    const l = top?.lines[i];
    const perMsf = l && l.perMSF !== null ? ` ($${l.perMSF.toFixed(2)}/MSF)` : "";
    const parts = [
      boardLabelOf(ln, ctx),
      hasSize(ln) ? sheetSizeText(ln) : "no size",
      `${outsOf(ln)} out`,
      l ? `${CUSTOM_COST_SOURCE_TEXT[l.source]} $${l.costPerSheet.toFixed(4)}/sheet${perMsf}` : "",
    ];
    say(lineName(ln, i), parts.filter(Boolean).join(" · "));
  });
  if (R.minOrderCharge > 0) say("Minimum order", `$${R.minOrderCharge.toFixed(2)}`);

  return {
    columns,
    rows: rowsOf(columns),
    summary,
    warnings: [...new Set(warnings)],
    nearBreaks: [],
    oneTime,
    alternatives: [],
  };
};

const dimsOf = (I: CustomInputs) =>
  I.dims.L > 0 && I.dims.W > 0 ? { length: I.dims.L, width: I.dims.W, depth: I.dims.D } : null;

/** "12 × 10 × 8", less a size not given. */
const insideText = ({ dims: { L, W, D } }: CustomInputs) =>
  dimsText(...[L, W, D].filter((x) => x > 0));

const describe = (I: CustomInputs, ctx: QuotingContext): QuoteDescription => {
  const dims = dimsOf(I);
  const words = CUSTOM_STYLES.find((s) => s.value === I.style)?.words ?? I.style;
  const material = I.board
    .map((ln) => [ln.desc, boardLabelOf(ln, ctx)].filter(Boolean).join(": "))
    .filter(Boolean);
  const labels = [...new Set(I.board.map((ln) => boardLabelOf(ln, ctx)).filter(Boolean))];
  const R = customRatesInUse(ctx);
  const steps = I.ops.map((op) => `${op.desc} ${centreOf(R, op.workcenterId)?.name ?? ""}`);
  const extras = [...I.extras.map((x) => x.desc), ...(I.priceExtras ?? []).map(priceExtraLabel)];
  const join = joinOfSteps([...steps, ...extras]);
  // Printed by a step or bought outside, with no colours said: the copy must not call it plain.
  const printedSomehow =
    I.print === undefined &&
    [...steps, ...extras, ...I.tooling.map((t) => t.desc)].some((s) =>
      /\b(print|litho|flexo)/i.test(s),
    );
  return {
    title: `${I.style || "Custom"}${dims ? ` ${insideText(I)} ID` : ""}`,
    dims,
    dimsAre: dims ? "ID" : null,
    lines: [
      [words, dims ? `${insideText(I)} in (inside)` : ""].filter(Boolean).join(" · "),
      ...(material.length ? [`Material: ${material.join("; ")}`] : []),
      ...(I.print ? [`Printed ${coloursText(I.print.inks.length, I.print.inks)}`] : []),
      ...(printedSomehow ? ["Printed"] : []),
      ...(join === "" ? [] : [join]),
      ...(I.handHoles ? ["With hand holes"] : []),
      ...(I.dieRef && !chargesDie(I) ? ["Uses your existing cutting die"] : []),
    ].filter(Boolean),
    boardLabel: labels.length ? labels.join("; ") : null,
    ...(printedSomehow ? {} : { colours: I.print?.inks.length ?? 0 }),
    ...(I.print ? { inks: I.print.inks } : {}),
    ...(join === "" ? {} : { join }),
  };
};

/** A step runs on a die cutter, or the style is die cut and no step cuts it without a die. */
const needsDie = (I: CustomInputs): boolean => {
  const runsOn = (centre: string) =>
    I.ops.some((op) => [`wc_${centre}`, `${BOX_CENTRE}${centre}`].includes(op.workcenterId));
  return DIE_CUTTERS.some(runsOn) || (I.style === "Die-cut" && I.ops.length > 0 && !runsOn("cnc"));
};

/** The quote names its die, or has one among its tooling with its cost or how it stands. */
const saysDie = (I: CustomInputs): boolean =>
  !!I.dieRef ||
  I.tooling.some(
    (t) =>
      oneTimeKind(t.desc) === "die" &&
      (t.cost > 0 || t.toConfirm === true || isFreeTooling(t.status)),
  );

/** A new die is quoted, in the tooling lines or billed once: the number is then that die's. */
const chargesDie = (I: CustomInputs): boolean =>
  [
    ...I.tooling.map((t) => ({ ...t, label: t.desc, amount: t.cost })),
    ...(I.oneTimeCharges ?? []),
  ].some(
    (t) =>
      oneTimeKind(t.label) === "die" &&
      !isFreeTooling(t.status) &&
      (t.toConfirm === true || t.amount > 0),
  );

/** Each blank's share of a line's sheet, for a line with no blank typed: strips across its length. */
const sheetShare = (ln: CustomBoardLine) => {
  const outs = Math.round(outsOf(ln));
  return {
    w: ln.sheetW,
    l: Math.floor((ln.sheetL / outs) * 16) / 16,
    layout: { across: 1, along: outs, turned: false },
  };
};
/** The stock sheet a line is cut from, which its job takes from stock. */
const lineStockSheet = (ln: CustomBoardLine | undefined) =>
  ln?.stock || ln?.board?.custom?.stockPartNo ? { stockSheet: { w: ln.sheetW, l: ln.sheetL } } : {};
const SHARE_NOTE = "Blank worked out from the sheet and its number out: check it on the item";

const toSpec = (I: CustomInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const R = customRatesInUse(ctx);
  const eff = effective(I, R, ctx);
  const b = customBreak(I, R, ctx, column.qty);
  const first = I.board[0];
  const route: Array<SpecRouteDraft> = I.ops.map((op, i) => {
    const w = centreOf(R, op.workcenterId);
    const words = op.desc.trim();
    return {
      machineKey: op.workcenterId,
      label: op.desc || w?.name || `Step ${i + 1}`,
      ...(words && words !== w?.name ? { words } : {}),
      setupMinutes: op.setupMin,
      runPerHour: op.runPerHr,
      basis: op.basis === "sheets" ? "sheets" : "pieces",
      operators: crewOf(op, w),
      machineCode: w?.machineCode ?? null,
      ...(w?.kind === "outside" && w.outsideProcessCode
        ? { outsideProcessCode: w.outsideProcessCode }
        : {}),
    };
  });
  const inside = dimsOf(I) ? ` · inside ${insideText(I)} in` : "";
  const blank = I.blank ? ` · blank ${dimsText(I.blank.w, I.blank.l)}` : "";
  const notes = [`Style: ${I.style}${inside}${blank}`];
  I.board.forEach((ln, i) => {
    const what = [ln.desc, boardLabelOf(ln, ctx)].filter(Boolean).join(" — ");
    const size = ln.sheetW > 0 ? ` ${inchesText(ln.sheetW)}×${inchesText(ln.sheetL)}` : "";
    notes.push(
      `Board ${i + 1}: ${what}${size} · ${outsOf(ln)} out · ${ln.piecesPerUnit} pc/unit · ${intText(b.lines[i]?.sheets ?? 0)} sheets incl. waste`,
    );
  });
  if (I.print) notes.push(`Print: ${coloursLabel(I.print.inks.length, I.print.inks)}`);
  if (I.dieRef) notes.push(`Die: ${I.dieRef}`);
  I.ops.forEach((op, i) => {
    const hrs = num(b.ops[i]?.hrs).toFixed(2);
    notes.push(`Step ${i + 1}: ${op.desc || op.workcenterId} · ${hrs} h`);
  });
  if (I.extras.length) {
    const extras = I.extras.map((x) => `${x.desc || "extra"} (per ${x.per})`);
    notes.push(`Extras: ${extras.join("; ")}`);
  }
  if (I.tooling.length)
    notes.push(`Tooling: ${I.tooling.map((t) => t.desc || "tooling").join("; ")}`);
  const dieCut = customDieCut(I);
  const die = customDieLayout(I);
  if (die) notes.push(dieSheetNote(die));
  const dieParts = die
    ? {
        layout: { across: die.across, along: die.along, turned: die.turned },
        ...specDieSize(die),
      }
    : {};
  const share = !I.blank && first && hasSize(first) ? sheetShare(first) : null;
  const d = describe(I, ctx);
  const orderSheets = orderSheetsFor(I, b, ctx, eff.wastePct);
  // Several board lines (a box and its insert), or one line of several pieces a unit: each line
  // is an item of its own and the unit a kit of them (docs/quoting.md, "Pieces"), so the job
  // counts every piece. A sheet-basis step that names a line cuts that line;
  // one that counts every line runs on each; a unit-basis step is the unit's own (assembly).
  const made = I.board
    .map((ln, i) => ({ ln, i }))
    .filter(({ ln }) => hasSize(ln) && ln.piecesPerUnit > 0);
  const pieces: Array<SpecPieceDraft> = made.map(({ ln, i }) => {
    const outs = Math.round(outsOf(ln));
    // The first line's blank is the quote's; the others are a share of their sheet.
    const own = i === 0 && I.blank ? I.blank : null;
    const share = sheetShare(ln);
    const label = lineName(ln, i);
    const boardLabel = boardLabelOf(ln, ctx) || null;
    return {
      key: `line${i}`,
      label,
      description: `${label} for ${d.title}`,
      perUnit: ln.piecesPerUnit,
      blankWidthIn: (own ?? share).w,
      blankLengthIn: (own ?? share).l,
      numberUp: outs,
      ...(own ? dieParts : { layout: share.layout }),
      orderedSheet: { widthIn: ln.sheetW, lengthIn: ln.sheetL, custom: true },
      ...lineStockSheet(ln),
      dieCut,
      // The print is on the box: the first line. An insert or a pad goes in plain.
      ...(i === made[0]?.i && I.print
        ? { print: { colours: I.print.inks.length, inks: I.print.inks } }
        : {}),
      board: ln.board,
      boardLabel,
      route: route.filter((_, k) => {
        const op = I.ops[k];
        return op?.basis === "sheets" && (op.boardIdx === null || op.boardIdx === i);
      }),
      jobNotes: [
        `${label}: ${ln.piecesPerUnit} a unit of ${d.title}`,
        `Sheet ${sheetSizeText(ln)} · ${outs} out${boardLabel ? ` · ${boardLabel}` : ""}`,
        ...(own ? [] : [SHARE_NOTE]),
      ],
    };
  });
  const kit = pieces.length >= 2 || pieces.some((p) => p.perUnit !== 1);
  if (share && !kit && share.layout.along > 1) notes.push(SHARE_NOTE);
  const flat = !(I.dims.L > 0 || I.dims.W > 0 || I.dims.D > 0) && !kit ? I.blank : null;
  return {
    style: I.style || "Custom",
    description: d.title,
    // With only a blank typed, the item is as big as its blank.
    lengthIn: flat?.l ?? I.dims.L,
    widthIn: flat?.w ?? I.dims.W,
    depthIn: I.dims.D,
    blankWidthIn: I.blank?.w ?? share?.w ?? 0,
    blankLengthIn: I.blank?.l ?? share?.l ?? 0,
    numberUp: first ? outsOf(first) : 1,
    ...(share ? { layout: share.layout } : dieParts),
    dieCut,
    ...(I.dieRef ? { dieRef: I.dieRef } : {}),
    ...(I.handHoles ? { handHoles: "full_cut" as const } : {}),
    printed: I.print !== undefined,
    colours: I.print?.inks.length ?? 0,
    ...(I.print ? { inks: I.print.inks, printMethod: "flexo" as const } : {}),
    board: first?.board ?? null,
    boardLabel: d.boardLabel,
    ...lineStockSheet(first),
    route,
    sheets: orderSheets,
    jobNotes: notes,
    ...outsideWorkPart(I.extras),
    ...(kit
      ? { kit: { pieces, route: route.filter((_, k) => I.ops[k]?.basis !== "sheets") } }
      : {}),
  };
};

/** The custom rate table in use: saved values merged over the placeholders. */
export const customRates = (ctx: QuotingContext): CustomRates =>
  mergeRates(CUSTOM_DEFAULT_RATES, ctx.savedRates("custom"));

/**
 * The table a quote's operations pick from and are priced on: the custom rate table and every
 * other machine RL has (`withEveryMachine`). The rates screen edits `customRates` alone.
 */
export const customRatesInUse = (ctx: QuotingContext): CustomRates =>
  withEveryMachine(customRates(ctx), ctx);

const defaults = (ctx: QuotingContext): CustomInputs => {
  const R = customRates(ctx);
  return {
    columns: { mode: "qty", values: [...R.columns] },
    style: "Custom",
    dims: { L: 0, W: 0, D: 0 },
    blank: null,
    board: [newCustomBoardLine()],
    ops: [],
    extras: [],
    tooling: [],
    freight: { cost: 0, billing: "separate" },
    wastePct: R.defaultWastePct,
    marginPct: R.defaultMarginPct,
    overheadPct: null,
  };
};

const normalize = (raw: unknown, ctx: QuotingContext): CustomInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const dims = recordOf(raw.dims);
  const stored = recordOf(raw.blank);
  const blank = { w: num(stored.w), l: num(stored.l) };
  const freight = recordOf(raw.freight);
  const print = readJobPrint(raw.print);
  const dieRef = str(raw.dieRef).trim();
  return withCustomDie({
    columns: { mode: "qty", values: normalizeColumns(raw.columns, d.columns).values },
    style: str(raw.style, d.style) || d.style,
    dims: {
      L: Math.max(0, num(dims.L)),
      W: Math.max(0, num(dims.W)),
      D: Math.max(0, num(dims.D)),
    },
    blank: blank.w > 0 && blank.l > 0 ? blank : null,
    ...(print ? { print } : {}),
    ...(dieRef ? { dieRef } : {}),
    ...flagIf(raw, "handHoles"),
    board: Array.isArray(raw.board) ? rowsIn(raw.board, normalizeLine) : d.board,
    ops: rowsIn(raw.ops, normalizeOp),
    extras: rowsIn(raw.extras, normalizeExtra),
    tooling: rowsIn(raw.tooling, normalizeTooling),
    freight: {
      cost: num(freight.cost),
      billing: freight.billing === "include" ? "include" : "separate",
    },
    wastePct: "wastePct" in raw ? numOrNull(raw.wastePct) : d.wastePct,
    marginPct: "marginPct" in raw ? numOrNull(raw.marginPct) : d.marginPct,
    overheadPct: numOrNull(raw.overheadPct),
    ...gpByColIfAny(raw),
  });
};

export const customEngine: QuoteEngine<CustomInputs> = {
  id: "custom",
  title: "Custom (free-form)",
  sub: "Any board, operations and extras",
  group: "Other",
  order: 200,
  ratesKey: "custom",
  columnModes: ["qty"],
  unit: "units",
  defaults,
  normalize,
  calc,
  describe,
  toSpec,
  defaultRates: () => clone(CUSTOM_DEFAULT_RATES),
  rates: customRates,
};
