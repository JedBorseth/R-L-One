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
import {
  blankFitsSheet,
  fitsInRows,
  overDie,
  overLayout,
  sheetTooSmallText,
} from "../over-layout.ts";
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
import { blanksUp, DIE_CUTTERS } from "./boxes/geometry.ts";
import { coloursLabel, coloursText } from "./boxes/print.ts";
import { BOX_CENTRE, noCentreRate, withEveryMachine } from "./custom-centres.ts";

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

// ---------------------------------------------------------------------------------------
// Inputs

export type CustomBasis = "sheets" | "units";
export type CustomToolingBilling = "separate" | "amortize" | "absorb";
export type CustomFreightBilling = "separate" | "include";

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
  readonly basis: CustomBasis;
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
  readonly billing: CustomToolingBilling;
  /** Billed separately, at a cost still to be confirmed. */
  readonly toConfirm?: true;
  /** On file or the customer's own: nothing to charge, however it is billed. */
  readonly status?: ToolingStatus;
}

/**
 * What the job prints. It says so on the customer's copy and on the item; the cost of printing
 * stays in the operations, extras (ink) and tooling (plates), as before.
 */
export type CustomPrint = JobPrint;

export interface CustomInputs extends BaseInputs {
  /** RSC, HSC, FOL, Tray, Die-cut, Pad, Partition, Display, Insert, Custom. */
  readonly style: string;
  /** Inside dimensions, inches (0 = not given). */
  readonly dims: { readonly L: number; readonly W: number; readonly D: number };
  /** The blank chosen with "Suggest blank", inches. */
  readonly blank: { readonly w: number; readonly l: number } | null;
  /** Left out for a plain job. */
  readonly print?: CustomPrint;
  /** The number of the cutting die it runs on, new or existing; left out when none is given. */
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
  readonly freight: { readonly cost: number; readonly billing: CustomFreightBilling };
  /** null = the rate table's default. */
  readonly wastePct: number | null;
  readonly marginPct: number | null;
  /** null = settings.overheadPct. */
  readonly overheadPct: number | null;
}

// ---------------------------------------------------------------------------------------
// Rates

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

// ---------------------------------------------------------------------------------------
// Editor helpers (rl-erp quotes.js)

export const CUSTOM_STYLES: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "RSC", label: "RSC — regular slotted" },
  { value: "HSC", label: "HSC — half slotted" },
  { value: "FOL", label: "FOL — full overlap" },
  { value: "Tray", label: "Tray" },
  { value: "Die-cut", label: "Die-cut" },
  { value: "Pad", label: "Pad" },
  { value: "Partition", label: "Partition" },
  { value: "Display", label: "Display" },
  { value: "Insert", label: "Insert" },
  { value: "Custom", label: "Custom" },
];

/** How a style is written on the customer's copy. */
export const CUSTOM_STYLE_WORDS: Readonly<Record<string, string>> = {
  RSC: "Regular slotted container (RSC)",
  HSC: "Half slotted container (HSC)",
  FOL: "Full overlap container (FOL)",
  Tray: "Tray",
  "Die-cut": "Die-cut",
  Pad: "Pad",
  Partition: "Partition set",
  Display: "Display",
  Insert: "Insert",
  Custom: "Custom",
};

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

/** Typical routings to start from. */
export const CUSTOM_STARTERS: ReadonlyArray<{
  readonly label: string;
  readonly ops: ReadonlyArray<readonly [string, string]>;
}> = [
  {
    label: "RSC on folder-gluer",
    ops: [
      ["wc_ffg", "Print, fold & glue"],
      ["wc_pack", "Bundle & pallet"],
    ],
  },
  {
    label: "Die-cut box",
    ops: [
      ["wc_flatbed", "Die cut (flatbed)"],
      ["wc_glue", "Glue & tape"],
      ["wc_pack", "Bundle & pallet"],
    ],
  },
  {
    label: "Display",
    ops: [
      ["wc_cnc", "CNC cut"],
      ["wc_assembly", "Hand assembly"],
      ["wc_pack", "Bundle & pallet"],
    ],
  },
  {
    label: "Partitions",
    ops: [
      ["wc_slitter", "Slit & score"],
      ["wc_partition", "Partition assembly"],
      ["wc_pack", "Bundle & pallet"],
    ],
  },
  {
    label: "CNC short run",
    ops: [
      ["wc_cnc", "CNC cut"],
      ["wc_glue", "Glue & tape"],
      ["wc_pack", "Bundle & pallet"],
    ],
  },
];

/** A labour + overhead share of cost at or above this flags a labour-heavy job. */
export const CUSTOM_LABOUR_HEAVY_PCT = 40;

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

/** A new op on a work centre, with its default set-up, speed and counting basis. */
export const newCustomOp = (rates: CustomRates, workcenterId: string, desc?: string): CustomOp => {
  const w = rates.workcenters.find((x) => x.key === workcenterId);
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
  CUSTOM_STARTERS.flatMap((s) => {
    const steps = s.ops.map(([key, label]) => readyMadeSteps(rates, key, label));
    return steps[0]?.length ? [{ label: s.label, ops: steps.flat() }] : [];
  });

// ---------------------------------------------------------------------------------------
// Blank suggestion (calc.js `blank` / `customOutsOnSheet`)

/** Approximate board caliper / score allowance per flute, inches. */
export const CUSTOM_FLUTE_ALLOW: Readonly<Record<string, number>> = {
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
  CUSTOM_FLUTE_ALLOW[flute.toUpperCase()] !== undefined;
export const CUSTOM_GLUE_FLAP = 1.375;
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
  if (!(L > 0 && W > 0) || !(D > 0)) return null;
  const a =
    CUSTOM_FLUTE_ALLOW[String(flute || "C").toUpperCase()] ?? (CUSTOM_FLUTE_ALLOW.C as number);
  const st = style.toUpperCase();
  let w: number;
  let l: number;
  if (st === "RSC") {
    l = 2 * L + 2 * W + CUSTOM_GLUE_FLAP + 2 * a;
    w = D + W + 2 * a;
  } else if (st === "HSC") {
    l = 2 * L + 2 * W + CUSTOM_GLUE_FLAP + 2 * a;
    w = D + W / 2 + 1.5 * a;
  } else if (st === "FOL") {
    l = 2 * L + 2 * W + CUSTOM_GLUE_FLAP + 2 * a;
    w = D + 2 * W + 2 * a;
  } else if (st === "TRAY") {
    l = L + 2 * D + 2 * a;
    w = W + 2 * D + 2 * a;
  } else return null;
  return { w: ceil16(w), l: ceil16(l) };
};

/**
 * Suggested blanks to cut from a sheet, as a screen fills it in and as the box types count them:
 * a plain grid, the blank's width across the sheet's, so a box's flutes run up its sides. Outs typed
 * by hand are held to a looser rule (`over-layout.ts`), which also takes some of them turned.
 */
export const customOutsOnSheet = (
  blank: { readonly w: number; readonly l: number } | null,
  sheetW: number,
  sheetL: number,
): number => (blank ? blanksUp(blank, sheetW, sheetL) : 0);

// ---------------------------------------------------------------------------------------
// Normalize

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ""): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : d;
/** A number, or null when blank/missing/invalid. */
const optNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = numOr(v, Number.NaN);
  return Number.isFinite(x) ? x : null;
};
const arr = (v: unknown): ReadonlyArray<unknown> => (Array.isArray(v) ? v : []);

const normalizeBoardSpec = (v: unknown): BoardSpec | null => {
  if (!isRecord(v)) return null;
  const wall = v.wall === "DW" ? "DW" : "SW";
  const liner = v.liner === "white" || v.liner === "coated" ? v.liner : "kraft";
  const upgrades: Record<string, boolean | string> = {};
  if (isRecord(v.upgrades)) {
    for (const [k, x] of Object.entries(v.upgrades)) {
      if (typeof x === "boolean" || typeof x === "string") upgrades[k] = x;
    }
  }
  const { custom: _custom, ...stored } = clone(v) as Record<string, unknown>;
  return {
    ...stored,
    wall,
    flute: typeof v.flute === "string" ? v.flute : null,
    grade: str(v.grade, wall === "SW" ? "ECT32" : "ECT48"),
    liner,
    upgrades,
    supplier: str(v.supplier, "auto") || "auto",
    ...customBoardPart(v),
  } as BoardSpec;
};

/** A quote that names its die, new or existing, is die cut, whatever its style is called. */
export const customDieCut = (I: Pick<CustomInputs, "style" | "dieRef">): boolean =>
  I.style === "Die-cut" || !!I.dieRef;

/**
 * Whether the quote's blank may lie either way round on a sheet: not one the screen suggests (RSC,
 * HSC, FOL, Tray), which keeps its direction as it does on the box type the quote can move to.
 */
export const customBlankTurns = (I: Pick<CustomInputs, "style" | "dieRef">): boolean =>
  customDieCut(I) || !CUSTOM_BLANK_STYLES.includes(I.style);

/** The die the first line is cut with, on its sheet; null when it has none. */
export const customDieLayout = (
  I: Pick<CustomInputs, "style" | "dieRef" | "blank" | "board">,
): DieSheetLayout | null => {
  const line = I.board[0];
  if (!line?.dieSheet || !I.blank || !customDieCut(I)) return null;
  const lay = dieSheetLayout(line.dieSheet, I.blank);
  return line.stock ? dieOnSheet(lay, line.sheetW, line.sheetL) : lay;
};

/** The first line's sheet and outs, as its die sets them. */
export const withCustomDie = <I extends Pick<CustomInputs, "style" | "dieRef" | "blank" | "board">>(
  I: I,
): I => {
  const lay = customDieLayout(I);
  const [line, ...rest] = I.board;
  if (!lay || !line) return I;
  return {
    ...I,
    board: [{ ...line, sheetW: lay.sheetW, sheetL: lay.sheetL, outs: lay.out }, ...rest],
  };
};

/** The blank the box's size makes as it is now, whatever blank the quote was last given. */
export const customBlankNow = (I: Pick<CustomInputs, "style" | "dims" | "board">) =>
  customSuggestBlank(I.style, I.dims, I.board[0]?.board?.flute ?? "C");

/** To the sixteenth, as blanks are kept. */
const sameSize = (a: number, b: number) => Math.abs(a - b) < 1 / 32;

/** Whether a line's sheet is only a blank's size: made to it, and no sheet of its own. */
const isMadeTo = (
  line: Pick<CustomBoardLine, "sheetW" | "sheetL">,
  blank: CustomInputs["blank"],
): boolean => !!blank && sameSize(line.sheetW, blank.w) && sameSize(line.sheetL, blank.l);

/** Whether the first line's sheet was ordered to the quote's blank, as it holds it or makes it now. */
export const customSheetIsBlank = (
  I: Pick<CustomInputs, "style" | "dims" | "board" | "blank">,
): boolean => {
  const line = I.board[0];
  return !!line && !line.stock && (isMadeTo(line, I.blank) || isMadeTo(line, customBlankNow(I)));
};

/**
 * The blank the quote still holds though its size, style or flute has changed since, with the one
 * it makes now; null when they agree, and where the screen suggests none (a die cut, other styles).
 */
export const customOldBlank = (
  I: Pick<CustomInputs, "style" | "dieRef" | "dims" | "board" | "blank">,
) => {
  const now = customDieCut(I) ? null : customBlankNow(I);
  if (!I.blank || !now) return null;
  return sameSize(I.blank.w, now.w) && sameSize(I.blank.l, now.l) ? null : { held: I.blank, now };
};

const OLD_BLANK = "The blank on this quote, ";
const oldBlankText = ({ held, now }: NonNullable<ReturnType<typeof customOldBlank>>): string => {
  const size = (b: { readonly w: number; readonly l: number }) =>
    `${inchesText(b.w)} × ${inchesText(b.l)} in`;
  return `${OLD_BLANK}${size(held)}, and its sheet are for an earlier size, style or flute. The box now makes a blank of ${size(now)}. Until the quote takes the new one, its item is made with the old one.`;
};

/** Whether a quote's warning is the one about an old blank, which converting asks about too. */
export const isOldBlank = (warning: string): boolean => warning.startsWith(OLD_BLANK);

/**
 * The first line cut to the blank the box makes now: a sheet that was the old blank becomes the new
 * one, any other sheet stays with as many out as it gives. One the new blank doesn't fit becomes a
 * sheet of that size, no longer the stock sheet it was.
 */
export const withBlankNow = (I: CustomInputs): CustomInputs => {
  const old = customOldBlank(I);
  const [line, ...rest] = I.board;
  if (!old) return I;
  const { held, now } = old;
  if (!line) return { ...I, blank: now };
  const toSize = isMadeTo(line, held);
  const outs = toSize ? 0 : customOutsOnSheet(now, line.sheetW, line.sheetL);
  const { stock: _stock, ...own } = line;
  return {
    ...I,
    blank: now,
    board: [
      outs > 0 ? { ...line, outs } : { ...own, sheetW: now.w, sheetL: now.l, outs: 1 },
      ...rest,
    ],
  };
};

/**
 * The outs on the first line above what its sheet gives of the blank on the screen: the piece its
 * die cuts, else the one the box's size makes. A quote that shows neither is held to nothing.
 */
export const customOverLayout = (I: CustomInputs): ReadonlyArray<OverLayout> => {
  const line = I.board[0];
  if (!line) return [];
  const die = customDieLayout(I);
  if (die && I.blank) {
    const sheet = { w: die.sheetW, l: die.sheetL };
    return dieGoesOn(die, sheet.w, sheet.l)
      ? overDie("board.0", "blanks", die.out, I.blank, sheet)
      : overLayout("board.0", "blanks", die.out, fitsInRows(I.blank, sheet));
  }
  const blank = customDieCut(I) ? null : customBlankNow(I);
  return overLayout(
    "board.0",
    "blanks",
    line.outs,
    blank && fitsInRows(blank, { w: line.sheetW, l: line.sheetL }),
  );
};

const normalizeLine = (v: unknown): CustomBoardLine => {
  const o = isRecord(v) ? v : {};
  const dieSheet = readDieSheet(o.dieSheet);
  return {
    desc: str(o.desc),
    sheetW: Math.max(0, num(o.sheetW)),
    sheetL: Math.max(0, num(o.sheetL)),
    outs: numOr(o.outs, 1),
    // rl-erp: blank pieces per unit = 1
    piecesPerUnit: numOr(o.piecesPerUnit, 1),
    costPerSheet: optNum(o.costPerSheet),
    board: normalizeBoardSpec(o.board),
    msfOverride: optNum(o.msfOverride),
    ...(o.stock === true ? { stock: true as const } : {}),
    ...(dieSheet ? { dieSheet } : {}),
  };
};

const normalizeOp = (v: unknown): CustomOp => {
  const o = isRecord(v) ? v : {};
  const idx = optNum(o.boardIdx);
  return {
    workcenterId: str(o.workcenterId),
    desc: str(o.desc),
    setupMin: num(o.setupMin),
    runPerHr: num(o.runPerHr),
    basis: o.basis === "sheets" ? "sheets" : "units",
    boardIdx: o.basis === "sheets" && idx !== null && idx >= 0 ? Math.floor(idx) : null,
    crew: optNum(o.crew),
  };
};

const normalizeExtra = (v: unknown): CustomExtra => {
  const o = isRecord(v) ? v : {};
  return {
    desc: str(o.desc),
    cost: num(o.cost),
    per: o.per === "job" ? "job" : "unit",
    markup: o.markup !== false,
  };
};

const normalizeTooling = (v: unknown): CustomTooling => {
  const o = isRecord(v) ? v : {};
  return {
    desc: str(o.desc),
    cost: num(o.cost),
    billing: o.billing === "amortize" || o.billing === "absorb" ? o.billing : "separate",
    ...toConfirmIf(o.toConfirm),
    ...toolingStatusIf(o.status),
  };
};

// ---------------------------------------------------------------------------------------
// Costing (calc.js quoteOne)

export type CustomCostSource = "override" | "book" | "manual" | "board" | "stock" | "none";

export const CUSTOM_COST_SOURCE_TEXT: Readonly<Record<CustomCostSource, string>> = {
  override: "your price",
  book: "price book, to size",
  manual: "your $/MSF, to size",
  board: `${CUSTOM_BOARD_TEXT}, to size`,
  stock: STOCK_COST_TEXT,
  none: "no price yet",
};

const sqftOf = (w: number, l: number) => (num(w) * num(l)) / 144;

/** Sheets incl. waste for `qty` units: ⌈qty × pieces ÷ outs × (1 + waste %)⌉. */
export const customLineSheets = (line: CustomBoardLine, qty: number, wastePct: number): number => {
  const outs = line.outs > 0 ? line.outs : 1;
  const ppu = line.piecesPerUnit;
  if (!(qty > 0) || !(ppu > 0)) return 0;
  return Math.ceil(((qty * ppu) / outs) * (1 + wastePct / 100) - 1e-9);
};

/** The board with the line's sheet size (width = the shorter side) for the books' size adders. */
const sizedSpec = (line: CustomBoardLine, spec: BoardSpec): BoardSpec =>
  line.sheetW > 0 && line.sheetL > 0
    ? {
        ...spec,
        sheetW: Math.min(line.sheetW, line.sheetL),
        sheetL: Math.max(line.sheetW, line.sheetL),
      }
    : spec;

export interface CustomLineCost {
  readonly costPerSheet: number;
  readonly source: CustomCostSource;
  /** CAD per MSF used (book or typed), when priced by area. */
  readonly perMSF: number | null;
  /** Per-order board set-up, CAD (price books only). */
  readonly setup: number;
  readonly resolution: BoardResolution | null;
}

/** Cost per sheet (CAD) of one board line for an order of `msf` of it. */
export const customLineSheetCost = (
  line: CustomBoardLine,
  ctx: QuotingContext,
  msf: number,
): CustomLineCost => {
  const area = sqftOf(line.sheetW, line.sheetL);
  // A board typed on the quote carries its own price, whatever was typed before it.
  if (line.board?.custom) {
    const res = ctx.board.resolve(line.board, msf);
    return {
      costPerSheet: (res.perMSFCAD * area) / 1000,
      source: res.stockPartNo ? "stock" : "board",
      perMSF: res.perMSFCAD,
      setup: 0,
      resolution: res,
    };
  }
  if (line.costPerSheet !== null && line.costPerSheet > 0) {
    return {
      costPerSheet: line.costPerSheet,
      source: "override",
      perMSF: null,
      setup: 0,
      resolution: null,
    };
  }
  if (line.msfOverride !== null && line.msfOverride > 0) {
    return {
      costPerSheet: (line.msfOverride * area) / 1000,
      source: "manual",
      perMSF: line.msfOverride,
      setup: 0,
      resolution: null,
    };
  }
  if (line.board) {
    const res = ctx.board.resolve(sizedSpec(line, line.board), msf);
    if (res.ok && res.perMSFCAD > 0) {
      return {
        costPerSheet: (res.perMSFCAD * area) / 1000,
        source: "book",
        perMSF: res.perMSFCAD,
        setup: Math.max(0, num(res.setupCharge)),
        resolution: res,
      };
    }
    return { costPerSheet: 0, source: "none", perMSF: null, setup: 0, resolution: res };
  }
  return { costPerSheet: 0, source: "none", perMSF: null, setup: 0, resolution: null };
};

/** Hours on the work centre (elapsed): set-up + units ÷ run per hour. */
export const customOpHours = (op: CustomOp, qty: number, sheets: number): number => {
  const units = op.basis === "sheets" ? sheets : qty;
  return op.setupMin / 60 + (op.runPerHr > 0 ? units / op.runPerHr : 0);
};

/** The sheets an op runs: one board line (`boardIdx`) or all of them. */
export const customOpSheets = (op: CustomOp, sheetsByLine: ReadonlyArray<number>): number => {
  if (op.boardIdx !== null && sheetsByLine[op.boardIdx] !== undefined) {
    return sheetsByLine[op.boardIdx] as number;
  }
  return sheetsByLine.reduce((a, b) => a + b, 0);
};

/** Rate factor when an op's crew differs from the work centre's standard crew. */
export const customCrewFactor = (op: CustomOp, w: CustomWorkCentre | undefined): number => {
  const oc = op.crew ?? 0;
  const wcc = (w?.crew ?? 0) || 1;
  return oc > 0 ? oc / wcc : 1;
};

export interface CustomBreak {
  readonly qty: number;
  readonly sheets: number;
  readonly sqft: number;
  readonly boardCost: number;
  /** The suppliers' insert charges on the lines that ask for them, CAD. */
  readonly insertCost: number;
  readonly labourHrs: number;
  readonly crewHrs: number;
  readonly labourCost: number;
  readonly overheadCost: number;
  readonly extrasCost: number;
  readonly toolingCost: number;
  readonly freightCost: number;
  readonly totalCost: number;
  readonly unitCost: number;
  readonly price: number;
  readonly unitPrice: number;
  readonly toolingSeparate: number;
  readonly freightSeparate: number;
  readonly labourSharePct: number;
  readonly marginPct: number;
  /** The gross profit % the price was worked out at. */
  readonly gpPct: number;
  readonly lines: ReadonlyArray<{
    readonly sheets: number;
    readonly costPerSheet: number;
    readonly source: CustomCostSource;
    readonly perMSF: number | null;
    readonly setup: number;
    /** The supplier's insert charge on this line, CAD; not in `cost`. */
    readonly insert: number;
    readonly cost: number;
    readonly sqft: number;
    readonly msf: number;
    readonly resolution: BoardResolution | null;
  }>;
  readonly opsDetail: ReadonlyArray<{
    readonly hrs: number;
    readonly crewHrs: number;
    readonly rate: number;
    readonly cost: number;
  }>;
}

const effective = (I: CustomInputs, R: CustomRates, ctx: QuotingContext) => ({
  wastePct: Math.max(0, I.wastePct ?? R.defaultWastePct),
  // A margin below 0 would price under cost (the box engines clamp the same way).
  marginPct: Math.max(0, Math.min(95, I.marginPct ?? R.defaultMarginPct)),
  overheadPct: Math.max(0, I.overheadPct ?? ctx.settings.overheadPct),
});

/** One quantity break (calc.js `quoteOne`). */
export const customBreak = (
  I: CustomInputs,
  R: CustomRates,
  ctx: QuotingContext,
  qtyIn: number,
): CustomBreak => {
  const qty = num(qtyIn);
  const eff = effective(I, R, ctx);
  const gpPct = Math.max(0, Math.min(95, breakGp(I.gpByCol, `q${qty}`, eff.marginPct)));
  const margin = gpPct / 100;

  const lines = I.board.map((ln) => {
    const sheets = customLineSheets(ln, qty, eff.wastePct);
    const sqft = sheets * sqftOf(ln.sheetW, ln.sheetL);
    const c = customLineSheetCost(ln, ctx, sqft / 1000);
    const setup = sheets > 0 ? c.setup : 0;
    const insert = c.source === "book" ? insertChargeOf(c.resolution, sheets * c.costPerSheet) : 0;
    return {
      sheets,
      costPerSheet: c.costPerSheet,
      source: c.source,
      perMSF: c.perMSF,
      setup,
      insert,
      cost: sheets * c.costPerSheet + setup,
      sqft,
      msf: sqft / 1000,
      resolution: c.resolution,
    };
  });
  const sheetsByLine = lines.map((l) => l.sheets);
  const sheets = sheetsByLine.reduce((a, b) => a + b, 0);
  const boardCost = lines.reduce((a, l) => a + l.cost, 0);
  const insertCost = lines.reduce((a, l) => a + l.insert, 0);
  const sqft = lines.reduce((a, l) => a + l.sqft, 0);

  const opsDetail = I.ops.map((op) => {
    const w = R.workcenters.find((x) => x.key === op.workcenterId);
    const hrs = customOpHours(op, qty, customOpSheets(op, sheetsByLine));
    const f = customCrewFactor(op, w);
    const crew = op.crew !== null && op.crew > 0 ? op.crew : (w?.crew ?? 0) || 1;
    const ratePerHr = w?.ratePerHr ?? 0;
    // hrs × rate × factor, in rl-erp's order (floating point can move a cent otherwise)
    return { hrs, crewHrs: hrs * crew, rate: ratePerHr * f, cost: hrs * ratePerHr * f };
  });
  const labourHrs = opsDetail.reduce((a, o) => a + o.hrs, 0);
  const crewHrs = opsDetail.reduce((a, o) => a + o.crewHrs, 0);
  const labourCost = opsDetail.reduce((a, o) => a + o.cost, 0);
  const overheadCost = (labourCost * eff.overheadPct) / 100;

  let extrasMarkup = 0;
  let extrasPass = 0;
  for (const x of I.extras) {
    const c = x.cost * (x.per === "job" ? 1 : qty);
    if (x.markup) extrasMarkup += c;
    else extrasPass += c;
  }
  const extrasCost = extrasMarkup + extrasPass;

  let toolAmort = 0;
  let toolAbsorb = 0;
  let toolingSeparate = 0;
  for (const t of I.tooling) {
    if (isFreeTooling(t.status)) continue;
    if (t.billing === "amortize") toolAmort += t.cost;
    else if (t.billing === "absorb") toolAbsorb += t.cost;
    else if (!t.toConfirm) toolingSeparate += t.cost;
  }
  const toolingCost = toolAmort + toolAbsorb;

  const freightCost = I.freight.billing === "include" ? I.freight.cost : 0;
  const freightSeparate = I.freight.billing === "include" ? 0 : I.freight.cost;

  const totalCost =
    boardCost + insertCost + labourCost + overheadCost + extrasCost + toolingCost + freightCost;
  const marginBase = boardCost + insertCost + labourCost + overheadCost + extrasMarkup;
  const passThrough = extrasPass + toolAmort + freightCost;

  // The minimum order charge is on the finished price, extras and all (`withOrderMinimum`).
  const unitPrice = qty > 0 ? roundUnitPrice((marginBase / (1 - margin) + passThrough) / qty) : 0;
  const calcPrice = r2(unitPrice * qty);

  return {
    qty,
    sheets,
    sqft: r2(sqft),
    boardCost: r2(boardCost),
    insertCost: r2(insertCost),
    labourHrs: r2(labourHrs),
    crewHrs: r2(crewHrs),
    labourCost: r2(labourCost),
    overheadCost: r2(overheadCost),
    extrasCost: r2(extrasCost),
    toolingCost: r2(toolingCost),
    freightCost: r2(freightCost),
    totalCost: r2(totalCost),
    unitCost: qty > 0 ? r4(totalCost / qty) : 0,
    price: calcPrice,
    unitPrice,
    toolingSeparate: r2(toolingSeparate),
    freightSeparate: r2(freightSeparate),
    labourSharePct: totalCost > 0 ? r2(((labourCost + overheadCost) / totalCost) * 100) : 0,
    marginPct: calcPrice > 0 ? r2(((calcPrice - totalCost) / calcPrice) * 100) : 0,
    gpPct,
    lines: lines.map((l) => ({
      ...l,
      costPerSheet: r4(l.costPerSheet),
      cost: r2(l.cost),
      sqft: r2(l.sqft),
    })),
    opsDetail: opsDetail.map((o) => ({
      hrs: r4(o.hrs),
      crewHrs: r4(o.crewHrs),
      rate: r2(o.rate),
      cost: r2(o.cost),
    })),
  };
};

/** Quantities to price: positive, unique, in the order typed (as rl-erp). */
const quantities = (I: CustomInputs) => [
  ...new Set(I.columns.values.map(num).filter((x) => x > 0)),
];

// ---------------------------------------------------------------------------------------
// Result

const ROWS: ReadonlyArray<CalcRow> = [
  { key: "sheets", label: "Sheets incl. waste", fmt: "int", section: "Quantities" },
  { key: "sqft", label: "Board sq ft", fmt: "int" },
  { key: "labourHrs", label: "Labour hours", fmt: "num" },
  {
    key: "crewHrs",
    label: "Person-hours",
    fmt: "num",
    hint: "Hours × crew on each step",
  },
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
    hint: `Labour and overhead as a share of cost; ${CUSTOM_LABOUR_HEAVY_PCT}% or more is labour-heavy`,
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
      const why = !ln.board
        ? "no board picked"
        : l.resolution?.ok
          ? "the price book gives $0/MSF"
          : (l.resolution?.reason ?? "no price book prices it");
      return { unpriced: `${lineName(ln, i)}: ${why}` };
    }
    if (!(ln.sheetW > 0 && ln.sheetL > 0)) {
      return { unpriced: `${lineName(ln, i)}: no sheet size` };
    }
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
    if (!l || !(ln.sheetW > 0 && ln.sheetL > 0) || l.sheets <= 0) return [];
    const outs = ln.outs > 0 ? ln.outs : 1;
    const sheetsNet = Math.ceil((b.qty * ln.piecesPerUnit) / outs - 1e-9);
    return [
      {
        key: `line${i}`,
        label: lineName(ln, i),
        sheetW: ln.sheetW,
        sheetL: ln.sheetL,
        up: outs,
        piecesPerUnit: ln.piecesPerUnit,
        oversPct: wastePct,
        sheetsNet,
        sheets: l.sheets,
        msf: (l.sheets * sqftOf(ln.sheetW, ln.sheetL)) / 1000,
        boardLabel: boardLabelOf(ln, ctx) || ln.desc,
        yieldPct: null,
      },
    ];
  });

/** Column values: the rows, plus per-line / per-op details the form shows as live hints. */
const columnValues = (b: CustomBreak): Record<string, number | string | null> => {
  const v: Record<string, number | string | null> = {
    sheets: b.sheets,
    sqft: b.sqft,
    labourHrs: b.labourHrs,
    crewHrs: b.crewHrs,
    boardCost: b.boardCost,
    ...(b.insertCost > 0 ? { insertCharge: b.insertCost } : {}),
    labourCost: b.labourCost,
    overheadCost: b.overheadCost,
    extrasCost: b.extrasCost,
    toolingCost: b.toolingCost,
    freightCost: b.freightCost,
    totalCost: b.totalCost,
    unitCost: b.unitCost,
    labourSharePct: b.labourSharePct,
    unitPrice: b.unitPrice,
    marginPct: b.marginPct,
    price: b.price,
    separate:
      b.toolingSeparate + b.freightSeparate > 0 ? r2(b.toolingSeparate + b.freightSeparate) : null,
  };
  b.lines.forEach((l, i) => {
    v[`board.${i}.sheets`] = l.sheets;
    v[`board.${i}.cost`] = l.cost;
    v[`board.${i}.costPerSheet`] = l.costPerSheet;
    v[`board.${i}.perMSF`] = l.perMSF === null ? null : r2(l.perMSF);
    v[`board.${i}.setup`] = r2(l.setup);
    v[`board.${i}.source`] = l.source;
    v[`board.${i}.label`] = l.resolution?.ok ? l.resolution.label : null;
  });
  b.opsDetail.forEach((o, i) => {
    v[`ops.${i}.hrs`] = o.hrs;
    v[`ops.${i}.crewHrs`] = o.crewHrs;
    v[`ops.${i}.rate`] = o.rate;
    v[`ops.${i}.cost`] = o.cost;
  });
  return v;
};

const calc = (I: CustomInputs, ctx: QuotingContext): CalcResult => {
  const R = customRatesInUse(ctx);
  const eff = effective(I, R, ctx);
  const warnings: Array<string> = [];
  const qtys = quantities(I);
  const breaks = qtys.map((q) => customBreak(I, R, ctx, q));

  const columns: Array<CalcColumn> = breaks.map((b) => ({
    key: `q${b.qty}`,
    label: columnLabel("qty", b.qty),
    qty: b.qty,
    sqft: b.sqft,
    msf: r4(b.sqft / 1000),
    costPerPc: b.unitCost,
    pricePerPc: b.unitPrice,
    total: b.price,
    marginPct: b.marginPct,
    gpPct: b.gpPct,
    labourHrs: b.labourHrs,
    values: columnValues(b),
    orderSheets: orderSheetsFor(I, b, ctx, eff.wastePct),
    ...unpricedOf(I, b),
  }));

  // Warnings
  if (
    !I.board.length &&
    !I.ops.length &&
    !I.extras.length &&
    !I.priceExtras?.length &&
    !I.rateExtras?.length
  ) {
    warnings.push("Add a board line, an operation or an extra to price this quote.");
  }
  const top = breaks.reduce<CustomBreak | null>(
    (a, b) => (a === null || b.qty > a.qty ? b : a),
    null,
  );
  I.board.forEach((ln, i) => {
    const name = lineName(ln, i);
    if (!ln.board?.custom && ln.costPerSheet !== null && ln.costPerSheet > 0) return;
    if (!(ln.sheetW > 0 && ln.sheetL > 0)) {
      warnings.push(`${name}: enter the sheet size, or type a $/sheet.`);
      return;
    }
    if (!ln.board?.custom && ln.msfOverride !== null && ln.msfOverride > 0) return;
    if (!ln.board) {
      warnings.push(`${name}: no price yet. Pick a board or type a $/sheet.`);
      return;
    }
    const res = top?.lines[i]?.resolution;
    if (res && !(res.ok && res.perMSFCAD > 0)) {
      const why = res.ok ? "the price book gives $0/MSF" : (res.reason ?? "not found");
      warnings.push(`${name}: no board price (${why}). Type a $/MSF or $/sheet.`);
    }
    for (const w of res?.warnings ?? []) warnings.push(`${name}: ${w}`);
  });
  I.ops.forEach((op, i) => {
    const name = op.desc || `Operation ${i + 1}`;
    if (!op.workcenterId) warnings.push(`${name}: pick a work centre.`);
    else if (!R.workcenters.some((w) => w.key === op.workcenterId)) {
      warnings.push(`${name}: work centre "${op.workcenterId}" is not in the rate table.`);
    }
    const w = R.workcenters.find((x) => x.key === op.workcenterId);
    const unrated = w ? noCentreRate(w) : null;
    if (unrated !== null) warnings.push(`${name}: ${unrated}`);
    if (w && !(op.runPerHr > 0) && !(w.defaultRunPerHr > 0)) {
      warnings.push(
        `${name}: ${w.name} has no speed yet, so only its set-up is counted. Type how many it runs an hour.`,
      );
    }
    if (w?.kind === "outside" && !w.outsideProcessCode) {
      warnings.push(
        `${name}: ${w.name} is outside work with no outside process, so a won quote's step is made here. Set its process on Quoting rates.`,
      );
    } else if (w?.kind === "outside" && !w.machineCode) {
      warnings.push(
        `${name}: ${w.name} has an outside process but no RL One machine, so a won quote's route leaves the step off. Set its machine on Quoting rates.`,
      );
    }
    if (op.basis === "sheets" && !I.board.length) {
      warnings.push(`${name}: counted per sheet, but the quote has no board lines.`);
    }
  });
  const oldBlank = customOldBlank(I);
  if (oldBlank) warnings.push(oldBlankText(oldBlank));
  const heavy = breaks.find((b) => b.labourSharePct >= CUSTOM_LABOUR_HEAVY_PCT);
  if (heavy) {
    warnings.push(
      `Labour-heavy job: labour and overhead are ${Math.round(heavy.labourSharePct)}% of cost at ${intText(heavy.qty)} (${heavy.labourHrs.toFixed(1)} h). The run rates matter more than the board price; check them with the floor.`,
    );
  }

  // One-time charges
  const oneTime: Array<OneTimeCharge> = [];
  I.tooling.forEach((t, i) => {
    if (t.billing !== "separate") return;
    oneTime.push(
      ...oneTimeCharge(
        { key: `tooling${i}`, label: t.desc || "Tooling", kind: oneTimeKind(t.desc) },
        r2(t.cost),
        t.toConfirm,
        t.status,
      ),
    );
  });
  if (I.freight.billing === "separate" && I.freight.cost > 0) {
    oneTime.push({
      key: "freight",
      label: "Freight, per delivery",
      amount: r2(I.freight.cost),
      kind: "freight",
    });
  }

  // Summary
  const summary: Array<{ label: string; value: string }> = [];
  const d = I.dims;
  if (d.L > 0 && d.W > 0) {
    summary.push({
      label: "Inside",
      value: `${dimsText(...[d.L, d.W, d.D].filter((x) => x > 0))} in`,
    });
  }
  const die = customDieLayout(I);
  if (die) {
    summary.push(...dieSheetSummary(die));
    if (die.sheetW > 0 && (die.finishedW > die.sheetW || die.finishedL > die.sheetL))
      warnings.push("The die's finished size is bigger than the sheet it is cut from.");
  }
  const line = I.board[0];
  const sheet = { w: line?.sheetW ?? 0, l: line?.sheetL ?? 0 };
  if (!die && I.blank && !blankFitsSheet(I.blank, sheet, customBlankTurns(I))) {
    warnings.push(sheetTooSmallText(I.blank, sheet, line?.stock === true));
  }
  if (needsDie(I) && !saysDie(I)) {
    warnings.push(
      dieNotSaid(
        "",
        "add it under Tooling with its cost, To be confirmed or On file, or type its die number",
      ),
    );
  }
  if (I.blank)
    summary.push({
      label: "Blank",
      value: `${inchesText(I.blank.w)} × ${inchesText(I.blank.l)} in`,
    });
  summary.push({
    label: "Margin · waste · overhead",
    value: `${eff.marginPct}% · ${eff.wastePct}% · ${eff.overheadPct}% on labour`,
  });
  I.board.forEach((ln, i) => {
    const l = top?.lines[i];
    const size =
      ln.sheetW > 0 && ln.sheetL > 0
        ? `${inchesText(ln.sheetW)} × ${inchesText(ln.sheetL)}`
        : "no size";
    const label = boardLabelOf(ln, ctx);
    const price = l
      ? `${CUSTOM_COST_SOURCE_TEXT[l.source]} $${l.costPerSheet.toFixed(4)}/sheet${l.perMSF !== null ? ` ($${l.perMSF.toFixed(2)}/MSF)` : ""}`
      : "";
    summary.push({
      label: lineName(ln, i),
      value: [label, size, `${ln.outs > 0 ? ln.outs : 1} out`, price].filter(Boolean).join(" · "),
    });
  });
  if (R.minOrderCharge > 0) {
    summary.push({ label: "Minimum order", value: `$${R.minOrderCharge.toFixed(2)}` });
  }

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

// ---------------------------------------------------------------------------------------
// Describe and spec

const dimsOf = (I: CustomInputs) =>
  I.dims.L > 0 && I.dims.W > 0 ? { length: I.dims.L, width: I.dims.W, depth: I.dims.D } : null;

/** "Box: C flute · 32 ECT" per board line (rl-erp boardDesc). */
const materialLines = (I: CustomInputs, ctx: QuotingContext) =>
  I.board.map((ln) => [ln.desc, boardLabelOf(ln, ctx)].filter(Boolean).join(": ")).filter(Boolean);

const describe = (I: CustomInputs, ctx: QuotingContext): QuoteDescription => {
  const dims = dimsOf(I);
  const dimText = dims
    ? `${dimsText(...[dims.length, dims.width, dims.depth].filter((x) => x > 0))} ID`
    : "";
  const words = CUSTOM_STYLE_WORDS[I.style] ?? I.style;
  const material = materialLines(I, ctx);
  const labels = [...new Set(I.board.map((ln) => boardLabelOf(ln, ctx)).filter(Boolean))];
  const steps = I.ops.map((op) => {
    const centre = customRatesInUse(ctx).workcenters.find((w) => w.key === op.workcenterId);
    return `${op.desc} ${centre?.name ?? ""}`;
  });
  const extras = [...I.extras.map((x) => x.desc), ...(I.priceExtras ?? []).map(priceExtraLabel)];
  const join = joinOfSteps([...steps, ...extras]);
  // Printed by a step or bought outside, with no colours said: the copy must not call it plain.
  const printedSomehow =
    I.print === undefined &&
    [...steps, ...extras, ...I.tooling.map((t) => t.desc)].some((s) =>
      /\b(print|litho|flexo)/i.test(s),
    );
  return {
    title: [I.style || "Custom", dimText].filter(Boolean).join(" "),
    dims,
    dimsAre: dims ? "ID" : null,
    lines: [
      [words, dims ? `${dimText.replace(/ ID$/, "")} in (inside)` : ""].filter(Boolean).join(" · "),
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
  const outs = ln.outs > 0 ? Math.round(ln.outs) : 1;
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
  const sheetsByLine = b.lines.map((l) => l.sheets);
  const first = I.board[0];
  const route: Array<SpecRouteDraft> = I.ops.map((op, i) => {
    const w = R.workcenters.find((x) => x.key === op.workcenterId);
    return {
      machineKey: op.workcenterId,
      label: op.desc || w?.name || `Step ${i + 1}`,
      ...(op.desc.trim() && op.desc.trim() !== w?.name ? { words: op.desc.trim() } : {}),
      setupMinutes: op.setupMin,
      runPerHour: op.runPerHr,
      basis: op.basis === "sheets" ? "sheets" : "pieces",
      operators: op.crew !== null && op.crew > 0 ? op.crew : (w?.crew ?? 0) || 1,
      machineCode: w?.machineCode ?? null,
      ...(w?.kind === "outside" && w.outsideProcessCode
        ? { outsideProcessCode: w.outsideProcessCode }
        : {}),
    };
  });
  const dims = dimsOf(I);
  const notes: Array<string> = [];
  notes.push(
    `Style: ${I.style}${
      dims
        ? ` · inside ${[I.dims.L, I.dims.W, I.dims.D]
            .filter((x) => x > 0)
            .map(inchesText)
            .join(" × ")} in`
        : ""
    }${I.blank ? ` · blank ${inchesText(I.blank.w)} × ${inchesText(I.blank.l)}` : ""}`,
  );
  I.board.forEach((ln, i) => {
    notes.push(
      `Board ${i + 1}: ${[ln.desc, boardLabelOf(ln, ctx)].filter(Boolean).join(" — ")}${ln.sheetW > 0 ? ` ${inchesText(ln.sheetW)}×${inchesText(ln.sheetL)}` : ""} · ${ln.outs > 0 ? ln.outs : 1} out · ${ln.piecesPerUnit} pc/unit · ${intText(sheetsByLine[i] ?? 0)} sheets incl. waste`,
    );
  });
  if (I.print) notes.push(`Print: ${coloursLabel(I.print.inks.length, I.print.inks)}`);
  if (I.dieRef) notes.push(`Die: ${I.dieRef}`);
  I.ops.forEach((op, i) => {
    const o = b.opsDetail[i];
    if (o) notes.push(`Step ${i + 1}: ${op.desc || op.workcenterId} · ${o.hrs.toFixed(2)} h`);
  });
  if (I.extras.length) {
    notes.push(
      `Extras: ${I.extras.map((x) => `${x.desc || "extra"} (${x.per === "job" ? "per job" : "per unit"})`).join("; ")}`,
    );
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
  const share =
    !I.blank && first && first.sheetW > 0 && first.sheetL > 0 ? sheetShare(first) : null;
  const d = describe(I, ctx);
  const orderSheets = orderSheetsFor(I, b, ctx, eff.wastePct);
  // Several board lines (a box and its insert), or one line of several pieces a unit: each line
  // is an item of its own and the unit a kit of them (docs/quoting.md, "Pieces"), so the job
  // counts every piece. A sheet-basis step that names a line cuts that line;
  // one that counts every line runs on each; a unit-basis step is the unit's own (assembly).
  const made = I.board
    .map((ln, i) => ({ ln, i }))
    .filter(({ ln }) => ln.sheetW > 0 && ln.sheetL > 0 && ln.piecesPerUnit > 0);
  const pieces: Array<SpecPieceDraft> = made.map(({ ln, i }) => {
    const outs = ln.outs > 0 ? Math.round(ln.outs) : 1;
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
        `Sheet ${inchesText(ln.sheetW)} × ${inchesText(ln.sheetL)} · ${outs} out${boardLabel ? ` · ${boardLabel}` : ""}`,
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
    numberUp: first && first.outs > 0 ? first.outs : 1,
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

// ---------------------------------------------------------------------------------------
// Engine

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
  const dims = isRecord(raw.dims) ? raw.dims : {};
  const blank =
    isRecord(raw.blank) && num(raw.blank.w) > 0 && num(raw.blank.l) > 0
      ? { w: num(raw.blank.w), l: num(raw.blank.l) }
      : null;
  const freight = isRecord(raw.freight) ? raw.freight : {};
  const columns = normalizeColumns(raw.columns, d.columns);
  const print = readJobPrint(raw.print);
  const dieRef = str(raw.dieRef).trim();
  return withCustomDie({
    columns: { mode: "qty", values: columns.values },
    style: str(raw.style, d.style) || d.style,
    dims: {
      L: Math.max(0, num(dims.L)),
      W: Math.max(0, num(dims.W)),
      D: Math.max(0, num(dims.D)),
    },
    blank,
    ...(print ? { print } : {}),
    ...(dieRef ? { dieRef } : {}),
    ...(raw.handHoles === true ? { handHoles: true as const } : {}),
    board: Array.isArray(raw.board) ? raw.board.map(normalizeLine) : d.board,
    ops: arr(raw.ops).map(normalizeOp),
    extras: arr(raw.extras).map(normalizeExtra),
    tooling: arr(raw.tooling).map(normalizeTooling),
    freight: {
      cost: num(freight.cost),
      billing: freight.billing === "include" ? "include" : "separate",
    },
    wastePct: "wastePct" in raw ? optNum(raw.wastePct) : d.wastePct,
    marginPct: "marginPct" in raw ? optNum(raw.marginPct) : d.marginPct,
    overheadPct: optNum(raw.overheadPct),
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
