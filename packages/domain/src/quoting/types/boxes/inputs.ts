import type { BoardSpec } from "../../../Quote.ts";
import { customBoardPart, defaultBoardSpec } from "../../board.ts";
import {
  clamp,
  clone,
  DEFAULT_SETTINGS,
  normalizeColumns,
  normalizeGpByCol,
  num,
  numOr,
} from "../../common.ts";
import { type SetupFigures, setupFiguresPart } from "../../copied-rates.ts";
import { toConfirmIf, toolingStatusIf } from "../../one-time.ts";
import type {
  ColumnsInput,
  OneTimeInput,
  PriceExtra,
  QuotingContext,
  ToolingStatus,
} from "../../types.ts";
import { type DieSheet, newDieSheet, readDieSheet } from "./die-sheet.ts";
import {
  BOX_STYLES,
  blankInUse,
  blanksUp,
  cutFromStock,
  DIE_CUTTERS,
  FLAP_STYLES,
  isDw,
  padLayout,
} from "./geometry.ts";
import { type BoxPrint, normalizePrint } from "./print.ts";
import { BOXES_RATES_KEY, type BoxesRates, boxesRates } from "./rates.ts";
import { type PadRollStock, readRollStock } from "./roll-stock.ts";
import {
  type BoxBlankOverride,
  type BoxScoreOverride,
  readBlankOverride,
  readScoreOverride,
} from "./score-override.ts";

/**
 * The box quote types' inputs. One shape for every box type (they share rl-erp's boxpad
 * engine); `style` says which type it is and decides what the engine reads. Field names are
 * rl-erp's, except `gpPct` (rl-erp `gp`, docs/quoting.md) and `columns` (RL One's
 * `ColumnsInput` in place of rl-erp's columnsMode / columns / showSmall / smallQty).
 */

export type BoxStyleId = "slotted" | "pad" | "tray" | "wrap" | "specialty" | "diecut";
export type FlapStyle = "RSC" | "HSC" | "FOL" | "SLEEVE";
export type DieCutter = (typeof DIE_CUTTERS)[number];
/** 'flat' = the blank as typed; 'mailer' / 'rotray' = from inside sizes with allowances. */
export type DieShape = "flat" | "mailer" | "rotray";
export type SheetMode = "stock" | "custom" | "manual";

/** The sheet bought from the board supplier (rl-erp `orderSheets[0]`). */
export interface BoxOrderLine {
  /** true = size follows the blank, 1 up. */
  readonly auto: boolean;
  /** Inches. */
  readonly sheetW: number;
  readonly sheetL: number;
  readonly up: number;
  /** null = settings.oversPct. */
  readonly oversPct: number | null;
  /**
   * Cut from a stock sheet of that size (RL One only, see `cutFromStock`; pads and
   * die cut have `padSheet`): the number up follows the blank. Absent on a sheet typed by hand.
   */
  readonly stock?: true;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A cutting die on a quote. The number names the die; the cost, "to be confirmed" and the status
 * say what is billed. A number with none of those is a die they already have, at no charge; with
 * a cost it is a new die made to that number (docs/quoting.md, "Plates, dies and tooling").
 */
export interface CuttingDie {
  readonly cost: number;
  /** The die's number, new or existing; "" when it has none yet. */
  readonly number: string;
  readonly toConfirm?: true;
  readonly status?: ToolingStatus;
}

/**
 * Tolerant read of a stored die. Quotes saved before a die could have both a number and a cost
 * keep the number as `existingId`, which meant no charge whatever cost was left behind it: they
 * read as that number alone, so none of them is repriced.
 */
export const readDie = (raw: unknown): CuttingDie => {
  const die = isRecord(raw) ? raw : {};
  const existing = typeof die.existingId === "string" ? die.existingId.trim() : "";
  if (typeof die.number !== "string" && existing !== "") return { cost: 0, number: existing };
  return {
    cost: Math.max(0, numOr(die.cost, 0)),
    number: typeof die.number === "string" ? die.number.trim() : "",
    ...toConfirmIf(die.toConfirm),
    ...toolingStatusIf(die.status),
  };
};

export interface BoxesInputs {
  readonly columns: ColumnsInput;
  readonly style: BoxStyleId;
  /** rl-erp box type key (`BOX_TYPES`); slotted boxes and wraps follow the flaps and the board's wall. */
  readonly boxType: string;
  /** Slotted boxes only. */
  readonly flaps: FlapStyle;
  readonly dimsAre: "ID" | "OD";
  /** Inches. Pads and flat die cuts: L × W is the piece / blank. */
  readonly L: number;
  readonly W: number;
  readonly D: number;
  readonly glueTab: number;
  /** Small runs: the stock sheet actually cut from, and how many per sheet (null = none). */
  readonly actualW: number | null;
  readonly actualL: number | null;
  readonly perSheet: number | null;
  readonly board: BoardSpec;
  /** Manual $/MSF (CAD) used instead of the price books; null = price books. */
  readonly msfOverride: number | null;
  /**
   * The customer supplies the board: it is not in the price, and the item names none. Left out
   * when RL buys it, as on every quote saved before it could be said.
   */
  readonly boardSupplied?: true;
  /** The box is joined from two sheets (`canBeTwoSheets`); left out for one. */
  readonly twoSheets?: true;
  /**
   * Specialty boxes: colours, ink and plates are priced as on the other box types. Left out on
   * quotes saved before they were, whose printing is the Jumbo's hourly rate alone.
   */
  readonly pricedPrint?: true;
  /** Machine key (rate row) → ticked. */
  readonly machines: Readonly<Record<string, boolean>>;
  /** Gluing difficulty 1-4 (× the gluing $/pc). */
  readonly difficulty: number;
  /** Gross profit %, for every break that has none of its own in `gpByCol`. */
  readonly gpPct: number;
  /** Gross profit % chosen for single breaks, by column key (`q1000`, `s20000`, `small`). */
  readonly gpByCol: Readonly<Record<string, number>>;
  readonly freight: {
    /** Truck rate, $. 0 = no freight rows. */
    readonly truck: number;
    /** Pieces per pallet as typed; 0 = worked out from the pallet pattern (RL One). */
    readonly perPallet: number;
    /** Order qty the truck is spread over; null = each column's quantity. */
    readonly orderQty: number | null;
    /** This job's pallet, inches; null = the rate table's (RL One only). */
    readonly palletW: number | null;
    readonly palletL: number | null;
    /** This job's highest stack, inches; null = the rate table's (RL One only). */
    readonly loadHeight: number | null;
    /**
     * Pieces in a bundle (RL One only): null = the rate table's for how it ships
     * (`bundleQtyFolded` or `bundleQtyFlat`), 0 = not bundled. Optional so quotes saved
     * before it, and callers that build inputs by hand, read as null.
     */
    readonly bundleQty?: number | null;
  };
  readonly orderSheets: ReadonlyArray<BoxOrderLine>;
  /** Used when the style prints (Jumbo printing, or die cut printed on the cutter). */
  readonly print: BoxPrint;
  /** Extra key (rates.extras) → ticked. */
  readonly extras: Readonly<Record<string, boolean>>;
  /** Extra scores / slots: a note for the sheet order, no charge. */
  readonly scoreNote: string;
  /**
   * Scores set by hand in the quote's score editor, in place of the worked-out ones; absent
   * when they follow the sizes (and on quotes saved before RL One had it).
   */
  readonly scoreOverride?: BoxScoreOverride;
  /**
   * The blank's size set by hand in the score editor (Change sheet size), in place of the
   * worked-out one; absent when it follows the sizes (and on quotes saved before RL One had it).
   */
  readonly blankOverride?: BoxBlankOverride;
  /** Pads: count & band. */
  readonly band: boolean;
  /** Pads and die cut: the sheet the pieces are cut from. */
  readonly padSheet: { readonly mode: SheetMode; readonly stockW: number; readonly stockL: number };
  /**
   * Die cut: the die's number out, finished size and trim. Left out on quotes saved before they
   * had one, which lay the most pieces that fit on the stock sheet with no trim, and on a sheet
   * set by hand.
   */
  readonly dieSheet?: DieSheet;
  /**
   * Pads cut from a roll in place of board: the roll stock, its price and how it is cut. Left out
   * on a pad cut from a sheet, as on every quote saved before pads could come off a roll.
   */
  readonly rollStock?: PadRollStock;
  /** What Setup said the roll stock cost and weighed (`copied-rates.ts`). */
  readonly setupFigures?: SetupFigures;
  readonly dcMachine: DieCutter;
  readonly dcShape: DieShape;
  /** Die cut: printed on the rotary or the Jumbo. */
  readonly dcPrinted: boolean;
  /** Flatbed and handfed hand stripping difficulty 0-4. */
  readonly stripDiff: number;
  /** The die's number, and its one-time cost (or still to be confirmed) when it is a new one. */
  readonly die: CuttingDie;
  /** More one-time charges, which every quote type takes (`withOneTimeCharges`). */
  readonly oneTimeCharges?: ReadonlyArray<OneTimeInput>;
  /** Outside work and bought-in parts in the unit price (`withPriceExtras`). */
  readonly priceExtras?: ReadonlyArray<PriceExtra>;
}

const QTY_COLUMNS: ColumnsInput = { mode: "qty", values: [500, 1000, 2500, 5000] };

/**
 * A believable starting quote per style (rl-erp's per-style example inputs; made-up freight).
 * The gross profit is the boxes rate table's `gpPct`, so a new quote and a spec's costing
 * (both through here) start from the same margin.
 */
export const boxDefaults = (style: BoxStyleId, ctx?: QuotingContext): BoxesInputs => {
  const base: BoxesInputs = {
    columns: QTY_COLUMNS,
    style,
    boxType: "sw-rsc",
    flaps: "RSC",
    dimsAre: "ID",
    L: 12,
    W: 9,
    D: 13,
    glueTab: 1.625,
    actualW: null,
    actualL: null,
    perSheet: 1,
    board: defaultBoardSpec("SW"),
    msfOverride: null,
    machines: { gluing: true, jumboprint: true },
    difficulty: 1,
    gpPct: boxesRates(ctx?.savedRates(BOXES_RATES_KEY)).gpPct,
    gpByCol: {},
    freight: {
      truck: 0,
      perPallet: 0,
      orderQty: null,
      palletW: null,
      palletL: null,
      loadHeight: null,
      bundleQty: null,
    },
    orderSheets: [{ auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null }],
    print: { colours: 1, coverage: 25, plateCost: 0 },
    extras: {},
    scoreNote: "",
    band: false,
    // Staff start pads and die cut on a custom sheet; picking Stock sheet chooses one from stock.
    padSheet: { mode: "custom", stockW: 48, stockL: 80 },
    dcMachine: "rotary",
    dcShape: "flat",
    dcPrinted: false,
    stripDiff: 1,
    die: { cost: 0, number: "" },
  };
  switch (style) {
    case "slotted":
      return base;
    case "pad":
      return {
        ...base,
        boxType: "pad",
        L: 11,
        W: 11,
        D: 0,
        glueTab: 0,
        machines: { guillotine: true },
        columns: { mode: "qty", values: [1000, 5000, 10000, 25000] },
      };
    case "tray":
      return {
        ...base,
        boxType: "tray-staple",
        L: 16,
        W: 12,
        D: 3,
        glueTab: 0,
        machines: { aopack: true },
      };
    case "wrap":
      return {
        ...base,
        boxType: "5pw-sw",
        L: 16,
        W: 12,
        D: 4,
        glueTab: 0,
        machines: { aopack: true },
      };
    case "specialty":
      // rl-erp's Specialty starts from the jumbo.xlsm example: total sq ft brackets with a small-run column.
      // Round 24: no actual small-run sheet (the example's priced every new quote's small runs,
      // whatever the box); small runs use the blank until one is typed.
      return {
        ...base,
        boxType: "two-piece",
        L: 12.25,
        W: 9,
        D: 13.125,
        glueTab: 2,
        pricedPrint: true,
        actualW: null,
        actualL: null,
        perSheet: 1,
        columns: {
          mode: "sqft",
          values: (ctx?.settings.msfBands ?? DEFAULT_SETTINGS.msfBands).map((msf) => msf * 1000),
          small: { show: true, qty: 20 },
        },
      };
    case "diecut":
      return {
        ...base,
        boxType: "diecut",
        L: 20,
        W: 12,
        D: 3,
        glueTab: 0,
        machines: { rotary: true },
        columns: { mode: "qty", values: [1000, 2500, 5000, 10000] },
        dieSheet: newDieSheet(boxesRates(ctx?.savedRates(BOXES_RATES_KEY)).dcTrim),
      };
  }
};

const oneOf = <T extends string>(v: unknown, list: ReadonlyArray<T>, fallback: T): T =>
  typeof v === "string" && (list as ReadonlyArray<string>).includes(v) ? (v as T) : fallback;

const nullableNum = (v: unknown, fallback: number | null): number | null => {
  if (v === null || v === "") return null;
  if (v === undefined) return fallback;
  const x = numOr(v, Number.NaN);
  return Number.isFinite(x) ? x : fallback;
};

/** A size typed for this quote, or null for the rate table's. */
const positiveOrNull = (v: unknown): number | null => {
  const x = nullableNum(v, null);
  return x !== null && x > 0 ? x : null;
};

/** A bundle quantity: null for the rates' default, else a whole number of pieces, 0 = none. */
const bundleQtyOrNull = (v: unknown): number | null => {
  const x = nullableNum(v, null);
  return x === null ? null : Math.max(0, Math.round(x));
};

const flags = (v: unknown, fallback: Readonly<Record<string, boolean>>) => {
  if (!isRecord(v)) return { ...fallback };
  const out: Record<string, boolean> = {};
  for (const [k, x] of Object.entries(v)) out[k] = x === true;
  return out;
};

const normalizeBoard = (v: unknown, fallback: BoardSpec): BoardSpec => {
  if (!isRecord(v)) return clone(fallback);
  const wall = v.wall === "DW" ? "DW" : v.wall === "SW" ? "SW" : fallback.wall;
  const liner = oneOf(v.liner, ["kraft", "white", "coated"] as const, fallback.liner);
  const upgrades: Record<string, boolean | string> = {};
  if (isRecord(v.upgrades)) {
    for (const [k, x] of Object.entries(v.upgrades)) {
      if (typeof x === "boolean" || typeof x === "string") upgrades[k] = x;
    }
  }
  return {
    wall,
    flute:
      typeof v.flute === "string" && v.flute !== ""
        ? v.flute
        : v.flute === null
          ? null
          : fallback.flute,
    grade: typeof v.grade === "string" && v.grade !== "" ? v.grade : fallback.grade,
    liner,
    upgrades,
    ...(Array.isArray(v.extras) ? { extras: v.extras.filter((x) => typeof x === "string") } : {}),
    ...(typeof v.whiteTo === "string" ? { whiteTo: v.whiteTo } : {}),
    supplier: typeof v.supplier === "string" && v.supplier !== "" ? v.supplier : "auto",
    ...customBoardPart(v),
  };
};

/**
 * Keeps the inputs inside their style (rl-erp `applyStyle`): slotted boxes and wraps take the
 * single / double wall type from the board; die cut ticks exactly its cutter and picks the
 * blank formula from the shape; pads and die cut lay the piece on the sheet and order that
 * sheet at that number up (unless the sheet is set by hand). Any other box on a stock sheet
 * takes the number of blanks that fit it.
 */
export const applyStyle = (o: BoxesInputs, R: BoxesRates): BoxesInputs => {
  const st = BOX_STYLES[o.style];
  if (o.rollStock) {
    // Off a roll: the sheeter cuts it, and the die cutter when it is die cut. No sheet is bought.
    const die = o.rollStock.cut === "die" ? { [o.dcMachine]: true } : {};
    return { ...o, boxType: "pad", machines: { sheeter: true, ...die } };
  }
  let x = o;
  if (o.style === "slotted") {
    const fs = FLAP_STYLES[o.flaps] ?? FLAP_STYLES.RSC;
    x = { ...x, flaps: FLAP_STYLES[o.flaps] ? o.flaps : "RSC", boxType: isDw(o) ? fs.DW : fs.SW };
  } else if (o.style === "wrap") {
    x = { ...x, boxType: isDw(o) ? "5pw-dw" : "5pw-sw" };
  } else if (!st.types.includes(o.boxType)) {
    x = { ...x, boxType: st.types[0] ?? o.boxType };
  }
  if (st.dieCut) {
    const machines: Record<string, boolean> = { ...x.machines, jumboprint: false };
    for (const k of DIE_CUTTERS) machines[k] = k === x.dcMachine;
    x = {
      ...x,
      machines,
      boxType:
        x.dcShape === "mailer" ? "mailer" : x.dcShape === "rotray" ? "tray-rollover" : "diecut",
    };
  }
  if (st.padSheet && x.padSheet.mode !== "manual") {
    const lay = padLayout(x, x.padSheet.mode, R);
    const first = x.orderSheets[0];
    if (lay.up > 0 && first) {
      x = {
        ...x,
        orderSheets: [
          { ...first, auto: false, sheetW: lay.sheetW, sheetL: lay.sheetL, up: lay.up },
          ...x.orderSheets.slice(1),
        ],
      };
    }
  }
  const line = x.orderSheets[0];
  if (line && cutFromStock(x)) {
    const up = blanksUp(blankInUse(x, R), line.sheetW, line.sheetL);
    if (up > 0 && up !== line.up) {
      x = { ...x, orderSheets: [{ ...line, up }, ...x.orderSheets.slice(1)] };
    }
  }
  return x;
};

/** A saved score override, when it decodes; none otherwise (the scores follow the sizes). */
const scoreOverrideOf = (raw: unknown): { readonly scoreOverride?: BoxScoreOverride } => {
  const scoreOverride = readScoreOverride(raw);
  return scoreOverride ? { scoreOverride } : {};
};

/** A saved blank size set by hand, when it decodes; none otherwise (the blank follows the sizes). */
const blankOverrideOf = (raw: unknown): { readonly blankOverride?: BoxBlankOverride } => {
  const blankOverride = readBlankOverride(raw);
  return blankOverride ? { blankOverride } : {};
};

/**
 * A die-cut quote's die sheet. One saved with a sheet and no die sheet is older than they are and
 * keeps the layout it was priced on; inputs with neither (an import) start as a new quote does.
 */
const dieSheetOf = (
  raw: Readonly<Record<string, unknown>>,
  mode: SheetMode,
  d: BoxesInputs,
): { readonly dieSheet?: DieSheet } => {
  if (d.dieSheet === undefined || mode === "manual") return {};
  const read = readDieSheet(raw.dieSheet, d.dieSheet.trimW);
  if (read) return { dieSheet: read };
  return raw.padSheet === undefined ? { dieSheet: d.dieSheet } : {};
};

/** Tolerant read: anything missing or invalid takes the style's default. */
export const normalizeBoxes = (
  style: BoxStyleId,
  raw: unknown,
  R: BoxesRates,
  ctx?: QuotingContext,
): BoxesInputs => {
  const d = boxDefaults(style, ctx);
  const o = isRecord(raw) ? raw : {};
  const n = (v: unknown, fb: number) => numOr(v, fb);
  const firstRaw =
    Array.isArray(o.orderSheets) && isRecord(o.orderSheets[0]) ? o.orderSheets[0] : {};
  const firstDef = d.orderSheets[0] as BoxOrderLine;
  const ps = isRecord(o.padSheet) ? o.padSheet : {};
  const sheetMode = oneOf(ps.mode, ["stock", "custom", "manual"] as const, d.padSheet.mode);
  const fr = isRecord(o.freight) ? o.freight : {};
  // rl-erp round 9: a saved "ritesize" tick is AOpack.
  const machinesRaw = isRecord(o.machines) ? { ...o.machines } : undefined;
  if (machinesRaw && "ritesize" in machinesRaw) {
    if (!("aopack" in machinesRaw)) machinesRaw.aopack = machinesRaw.ritesize;
    delete machinesRaw.ritesize;
  }
  const rollStock = style === "pad" ? readRollStock(o.rollStock) : undefined;
  const inputs: BoxesInputs = {
    columns: normalizeColumns(o.columns, d.columns),
    style,
    boxType: typeof o.boxType === "string" ? o.boxType : d.boxType,
    flaps: oneOf(o.flaps, ["RSC", "HSC", "FOL", "SLEEVE"] as const, d.flaps),
    dimsAre: o.dimsAre === "OD" ? "OD" : "ID",
    L: Math.max(0, n(o.L, d.L)),
    W: Math.max(0, n(o.W, d.W)),
    D: Math.max(0, n(o.D, d.D)),
    glueTab: Math.max(0, n(o.glueTab, d.glueTab)),
    actualW: nullableNum(o.actualW, d.actualW),
    actualL: nullableNum(o.actualL, d.actualL),
    perSheet: nullableNum(o.perSheet, d.perSheet),
    board: normalizeBoard(o.board, d.board),
    msfOverride: nullableNum(o.msfOverride, d.msfOverride),
    ...(o.boardSupplied === true && !rollStock ? { boardSupplied: true as const } : {}),
    ...(o.twoSheets === true ? { twoSheets: true as const } : {}),
    ...(o.pricedPrint === true && style === "specialty" ? { pricedPrint: true as const } : {}),
    machines: flags(machinesRaw, d.machines),
    difficulty: clamp(Math.round(n(o.difficulty, d.difficulty)) || 1, 1, 4),
    gpPct: clamp(n(o.gpPct ?? o.gp, d.gpPct), 0, 95),
    gpByCol: normalizeGpByCol(o.gpByCol),
    freight: {
      truck: Math.max(0, n(fr.truck, d.freight.truck)),
      perPallet: Math.max(0, n(fr.perPallet, d.freight.perPallet)),
      orderQty: nullableNum(fr.orderQty, d.freight.orderQty),
      palletW: positiveOrNull(fr.palletW),
      palletL: positiveOrNull(fr.palletL),
      loadHeight: positiveOrNull(fr.loadHeight),
      bundleQty: bundleQtyOrNull(fr.bundleQty),
    },
    orderSheets: [
      {
        auto: firstRaw.auto !== false,
        sheetW: Math.max(0, n(firstRaw.sheetW, firstDef.sheetW)),
        sheetL: Math.max(0, n(firstRaw.sheetL, firstDef.sheetL)),
        up: Math.max(1, Math.round(n(firstRaw.up, 1)) || 1),
        oversPct: nullableNum(firstRaw.oversPct, null),
        ...(firstRaw.stock === true && firstRaw.auto === false ? { stock: true as const } : {}),
      },
    ],
    print: normalizePrint(o.print, d.print),
    extras: flags(o.extras, d.extras),
    scoreNote: typeof o.scoreNote === "string" ? o.scoreNote : d.scoreNote,
    ...scoreOverrideOf(o.scoreOverride),
    ...blankOverrideOf(o.blankOverride),
    band: o.band === true,
    padSheet: {
      mode: sheetMode,
      stockW: Math.max(0, n(ps.stockW, d.padSheet.stockW)),
      stockL: Math.max(0, n(ps.stockL, d.padSheet.stockL)),
    },
    ...dieSheetOf(o, sheetMode, d),
    ...(rollStock ? { rollStock, ...setupFiguresPart(o) } : {}),
    dcMachine: oneOf(o.dcMachine, DIE_CUTTERS, d.dcMachine),
    dcShape: oneOf(o.dcShape, ["flat", "mailer", "rotray"] as const, d.dcShape),
    dcPrinted: o.dcPrinted === true,
    stripDiff: clamp(Math.round(n(o.stripDiff, d.stripDiff)), 0, 4),
    die: readDie(o.die),
  };
  return applyStyle(inputs, R);
};

/** The difficulty, clamped as rl-erp reads it. */
export const difficultyOf = (inp: BoxesInputs) => clamp(num(inp.difficulty) || 1, 1, 4);
