import type { BoardSpec } from "../../Quote.ts";
import { num, numOr } from "../common.ts";
import type { CalcColumn, CalcResult, QuoteEngine, QuotingContext, SpecDraft } from "../types.ts";
import { type BoxGeometry, calcBoxes } from "./boxes/calc.ts";
import { allowanceOf, FLAP_STYLES, fluteNotListed } from "./boxes/geometry.ts";
import {
  type BoxesInputs,
  type BoxOrderLine,
  type BoxStyleId,
  boxDefaults,
  type FlapStyle,
  normalizeBoxes,
} from "./boxes/inputs.ts";
import { BOXES_RATES_KEY, type BoxesRates, boxesRates, defaultBoxesRates } from "./boxes/rates.ts";
import { calcRollPad, rollPadAtTodaysRates, rollPadToSpec } from "./boxes/roll-pad.ts";
import { boxesToSpec, describeBoxes } from "./boxes/spec.ts";

/**
 * Box quote types on one engine, a port of rl-erp legacy/js/templates/boxpad.js (current
 * rounds 9-16 of rl-erp docs/CONTRACT-10.md): slotted boxes (RSC / HSC / FOL / sleeve by
 * `flaps`), pads, trays, 5-panel wraps, specialty boxes (two-piece, FOL top with RSC bottom,
 * manual blank) and die cut (rotary / Jumbo / flatbed). They share the inputs shape
 * (`BoxesInputs`, `style` says which type) and the rate table "boxes".
 * OWNER: boxes agent.
 *
 * Laminated quotes (lamination agent): price each piece on the Slotted boxes engine with
 * gluing off, no margin, quantity = laminated pieces × (1 + spoilage), as rl-erp's laminate.js
 * does:
 *
 *   const made = qtys.map((q) => Math.ceil(q * (1 + spoilPct / 100) - 1e-9));
 *   const outer = priceSlottedPiece(
 *     { flaps: "SLEEVE", board, L, W, D, glueTab: 1.625, machine: "jumboprint", print },
 *     made,
 *     ctx,
 *   );
 *   outer.columns[i]  // CalcColumn per made quantity, same order as `made`:
 *                     //   costPerPc (no margin), labourHrs,
 *                     //   values.material (board $/piece), values.printAdd (print add-on $/piece)
 *   outer.geometry    // blank (w × l), sqftBox, dims (ID / OD), scores
 *   outer.result      // warnings, summary ("$/MSF", "Outside (OD)"), oneTime (plates)
 *   outer.toSpec(outer.result.columns[i]!)  // route rows, sheets to order with scores, job notes
 *
 * `boxCaliper(board, ctx)` is the board caliper from the allowance table (rl-erp `calOf`), and
 * `FLAP_LAYERS` the board layers under the depth per flap style, for fitting the outer over the
 * inner.
 */

export type { BoxGeometry } from "./boxes/calc.ts";
export { boxGeometry, scoreText as boxScoreText } from "./boxes/calc.ts";
export * from "./boxes/die-sheet.ts";
export {
  BOX_STYLES,
  BOX_TYPES,
  blanksPerBox,
  boxType as boxTypeOf,
  canBeTwoSheets,
  DIE_CUTTER_LABELS,
  DIE_CUTTERS,
  dieSheetShown,
  FLAP_STYLES,
  missingBoxSize,
  pricesPrint,
  strippedByHand,
} from "./boxes/geometry.ts";
export type {
  BoxesInputs,
  BoxStyleId,
  CuttingDie,
  DieCutter,
  FlapStyle,
} from "./boxes/inputs.ts";
export { boxDefaults, normalizeBoxes } from "./boxes/inputs.ts";
export { boxOverLayout } from "./boxes/over.ts";
export * from "./boxes/print.ts";
export type { BoxExtraRate, BoxesRates, BoxMachineRate, FluteAllowance } from "./boxes/rates.ts";
export {
  boxesRates,
  defaultBoxesRates,
  type MachineCost as BoxMachineCost,
  machineCalc as boxMachineCost,
} from "./boxes/rates.ts";
export {
  firstRollStock,
  padOffRoll,
  padOnRollStock,
  rollPadLayout,
  rollPadTrim,
} from "./boxes/roll-pad.ts";
export type { PadRollLayout, PadRollStock } from "./boxes/roll-stock.ts";
export { padRollLayout, rollThicknessIn } from "./boxes/roll-stock.ts";
export {
  BoxBlankOverride,
  BoxScoreOverride,
  blankOverrideChange,
  MAX_SCORE_PARTS as BOX_MAX_SCORE_PARTS,
  scoreOverrideMismatch,
} from "./boxes/score-override.ts";
export type { ShippedPiece } from "./boxes/shipping.ts";
export { boxPallet, bundleQtyOf, bundlesText, shippedPiece } from "./boxes/shipping.ts";

const RATES_KEY = BOXES_RATES_KEY;

/** The boxes rate table in use: saved values merged over the placeholders. */
export const boxesRatesOf = (ctx: QuotingContext): BoxesRates =>
  boxesRates(ctx.savedRates(RATES_KEY));

const boxEngine = (meta: {
  readonly id: BoxStyleId;
  readonly title: string;
  readonly sub: string;
  readonly order: number;
  readonly unit: string;
  readonly group?: string;
  readonly columnModes: ReadonlyArray<"qty" | "sqft">;
}): QuoteEngine<BoxesInputs> => ({
  id: meta.id,
  title: meta.title,
  sub: meta.sub,
  group: meta.group ?? "Boxes",
  order: meta.order,
  ratesKey: RATES_KEY,
  columnModes: meta.columnModes,
  unit: meta.unit,
  defaults: (ctx) => normalizeBoxes(meta.id, boxDefaults(meta.id, ctx), boxesRatesOf(ctx), ctx),
  normalize: (raw, ctx) => normalizeBoxes(meta.id, raw, boxesRatesOf(ctx), ctx),
  calc: (inputs, ctx) =>
    inputs.rollStock
      ? calcRollPad(inputs, inputs.rollStock, boxesRatesOf(ctx), ctx)
      : calcBoxes(inputs, boxesRatesOf(ctx), ctx).result,
  describe: (inputs, ctx) => describeBoxes(inputs, boxesRatesOf(ctx), ctx),
  toSpec: (inputs, column, ctx) =>
    inputs.rollStock
      ? rollPadToSpec(inputs, inputs.rollStock, column, boxesRatesOf(ctx), ctx)
      : boxesToSpec(inputs, column, boxesRatesOf(ctx), ctx),
  defaultRates: defaultBoxesRates,
  rates: boxesRatesOf,
});

export const slottedEngine = boxEngine({
  id: "slotted",
  title: "Slotted boxes",
  sub: "RSC, HSC, FOL and sleeves",
  order: 10,
  unit: "boxes",
  columnModes: ["qty", "sqft"],
});
export const padEngine: QuoteEngine<BoxesInputs> = {
  ...boxEngine({
    id: "pad",
    title: "Pads",
    sub: "Cut from a stock or custom sheet, or from a roll",
    order: 20,
    unit: "pads",
    columnModes: ["qty", "sqft"],
  }),
  atTodaysRates: rollPadAtTodaysRates,
};
export const trayEngine = boxEngine({
  id: "tray",
  title: "Trays",
  sub: "Scored and slotted, shipped flat. Roll-over trays are under Die cut",
  order: 30,
  unit: "trays",
  columnModes: ["qty", "sqft"],
});
export const wrapEngine = boxEngine({
  id: "wrap",
  title: "5-panel wraps",
  sub: "Shipped flat",
  order: 40,
  unit: "wraps",
  columnModes: ["qty", "sqft"],
});
export const specialtyEngine = boxEngine({
  id: "specialty",
  title: "Specialty boxes",
  sub: "Two-piece, FOL top with RSC bottom, manual blank",
  order: 50,
  unit: "boxes",
  // rl-erp's Specialty starts on total sq ft brackets (the jumbo.xlsm layout).
  columnModes: ["sqft", "qty"],
});
export const diecutEngine = boxEngine({
  id: "diecut",
  title: "Die cut",
  sub: "Rotary, Jumbo, flatbed or handfed; mailers and roll-over trays",
  order: 60,
  group: "Die cut",
  unit: "pieces",
  columnModes: ["qty", "sqft"],
});

// ---------------------------------------------------------------------------------------
// Pricing one slotted piece (lamination)

/** One piece of a laminated box, as the lamination form describes it. */
export interface SlottedPiece {
  readonly flaps: FlapStyle;
  readonly board: BoardSpec;
  /** Inside sizes, inches. */
  readonly L: number;
  readonly W: number;
  readonly D: number;
  readonly glueTab?: number | undefined;
  /** The one machine it runs on (rl-erp: AOpack, Jumbo, or Jumbo printing for the outer). */
  readonly machine: "aopack" | "jumbo" | "jumboprint";
  readonly print?: BoxesInputs["print"] | undefined;
  readonly msfOverride?: number | null | undefined;
  /** The stock sheet it is cut from; null = ordered as its blank, one up. */
  readonly stockSheet?: PieceStockSheet | null | undefined;
  /** Joined from two sheets (`canBeTwoSheets`). */
  readonly twoSheets?: true | undefined;
  /** The customer supplies the board: none in the price. */
  readonly boardSupplied?: true | undefined;
  /** Hand holes are cut in it (the boxes rates' extra, on the Jumbo). */
  readonly handHoles?: boolean | undefined;
}

/** Board layers under the depth per flap style (RSC 4, HSC 2, FOL 6, sleeve 0). */
export const FLAP_LAYERS: Readonly<Record<FlapStyle, number>> = {
  RSC: FLAP_STYLES.RSC.layers,
  HSC: FLAP_STYLES.HSC.layers,
  FOL: FLAP_STYLES.FOL.layers,
  SLEEVE: FLAP_STYLES.SLEEVE.layers,
};

/** Board caliper (inches) from the boxes' flute allowance table. */
export const boxCaliper = (board: BoardSpec, ctx: QuotingContext): number => {
  return num(allowanceOf({ board }, boxesRatesOf(ctx)).cal);
};

/** `fluteNotListed` for a board on its own, from the boxes' allowance table. */
export const boardFluteNotListed = (
  board: BoardSpec,
  what: string,
  ctx: QuotingContext,
): string | null => fluteNotListed({ board }, boxesRatesOf(ctx), what);

/** The stock sheet one piece of a laminated product is cut from, inches. */
export interface PieceStockSheet {
  readonly w: number;
  readonly l: number;
}

/** A piece's stock sheet as saved; null when it has none (quotes saved before it could). */
export const readPieceStockSheet = (raw: unknown): PieceStockSheet | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const w = numOr(o.w, 0);
  const l = numOr(o.l, 0);
  return w > 0 && l > 0 ? { w, l } : null;
};

/** The sheet a piece is ordered on: its stock sheet at the blanks that fit, else its blank. */
const pieceSheet = (sheet: PieceStockSheet | null | undefined): BoxOrderLine =>
  sheet
    ? { auto: false, stock: true, sheetW: sheet.w, sheetL: sheet.l, up: 1, oversPct: null }
    : { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null };

/** Slotted boxes inputs for one piece: gluing off, no margin, quantity columns = `qtys`. */
export const slottedPieceInputs = (
  piece: SlottedPiece,
  qtys: ReadonlyArray<number>,
  ctx: QuotingContext,
): BoxesInputs => {
  const R = boxesRatesOf(ctx);
  const d = boxDefaults("slotted", ctx);
  const r4 = (v: number) => Math.round(num(v) * 10000) / 10000;
  return normalizeBoxes(
    "slotted",
    {
      ...d,
      flaps: piece.flaps,
      board: piece.board,
      msfOverride: piece.msfOverride ?? null,
      dimsAre: "ID",
      L: r4(piece.L),
      W: r4(piece.W),
      D: r4(piece.D),
      glueTab: piece.glueTab ?? 1.625,
      gpPct: 0,
      gpByCol: {},
      columns: { mode: "qty", values: [...qtys] },
      extras: piece.handHoles ? { handholes: true } : {},
      scoreNote: "",
      actualW: null,
      actualL: null,
      orderSheets: [pieceSheet(piece.stockSheet)],
      twoSheets: piece.twoSheets,
      boardSupplied: piece.boardSupplied,
      print: piece.print ?? d.print,
      machines: {
        gluing: false,
        aopack: piece.machine === "aopack",
        jumbo: piece.machine === "jumbo",
        jumboprint: piece.machine === "jumboprint",
      },
    },
    R,
    ctx,
  );
};

export interface PricedPiece {
  readonly inputs: BoxesInputs;
  readonly result: CalcResult;
  /** One column per quantity, sorted ascending and de-duplicated (as the columns are). */
  readonly columns: ReadonlyArray<CalcColumn>;
  readonly geometry: BoxGeometry;
  readonly toSpec: (column: CalcColumn) => SpecDraft;
}

/**
 * Prices one slotted piece at each quantity (no margin, no near breaks). Pass the quantities
 * already grossed up for spoilage. A column's `costPerPc` is the piece cost; its
 * `values.material` and `values.printAdd` split out board and the print add-on.
 */
export const priceSlottedPiece = (
  piece: SlottedPiece | BoxesInputs,
  qtys: ReadonlyArray<number>,
  ctx: QuotingContext,
): PricedPiece => {
  const R = boxesRatesOf(ctx);
  const inputs =
    "style" in piece
      ? normalizeBoxes(
          "slotted",
          { ...piece, gpPct: 0, gpByCol: {}, columns: { mode: "qty", values: [...qtys] } },
          R,
          ctx,
        )
      : slottedPieceInputs(piece, qtys, ctx);
  return pricedPiece(inputs, ctx);
};

const pricedPiece = (inputs: BoxesInputs, ctx: QuotingContext): PricedPiece => {
  const R = boxesRatesOf(ctx);
  // A piece of a laminated product is not what ships: no worked-out pallet for it.
  const built = calcBoxes(inputs, R, ctx, { near: false, alt: false, pallet: false });
  return {
    inputs,
    result: built.result,
    columns: built.result.columns,
    geometry: built.geometry,
    toSpec: (column) => boxesToSpec(inputs, column, R, ctx, { autoPallet: false }),
  };
};

/**
 * A flat piece cut to a typed blank, W (across the flutes) × L, bought one to a sheet
 * unless it is cut from a stock sheet: a
 * layer of a laminated product quoted by its blank size (an octagon, a laminated sheet).
 */
export interface FlatPiece {
  readonly board: BoardSpec;
  /** The blank, inches. */
  readonly W: number;
  readonly L: number;
  /** The machine it runs on, or none for a sheet bought to size and only laminated. */
  readonly machine: "none" | "aopack" | "jumbo" | "jumboprint";
  readonly print?: BoxesInputs["print"] | undefined;
  readonly msfOverride?: number | null | undefined;
  /** The stock sheet it is cut from; null = ordered as its blank, one up. */
  readonly stockSheet?: PieceStockSheet | null | undefined;
  /** Joined from two sheets (`canBeTwoSheets`). */
  readonly twoSheets?: true | undefined;
  /** The customer supplies the board: none in the price. */
  readonly boardSupplied?: true | undefined;
}

/**
 * Prices a flat piece at each quantity on the boxes engine (as a pad cut one up from a sheet
 * the blank's size): board price books, small runs, the machine, print set-up and ink; no
 * margin, no near breaks. Pass the quantities already grossed up for spoilage.
 */
export const priceFlatPiece = (
  piece: FlatPiece,
  qtys: ReadonlyArray<number>,
  ctx: QuotingContext,
): PricedPiece => {
  const R = boxesRatesOf(ctx);
  const d = boxDefaults("pad", ctx);
  const r4 = (v: number) => Math.round(num(v) * 10000) / 10000;
  const inputs = normalizeBoxes(
    "pad",
    {
      ...d,
      board: piece.board,
      msfOverride: piece.msfOverride ?? null,
      L: r4(piece.L),
      W: r4(piece.W),
      D: 0,
      glueTab: 0,
      gpPct: 0,
      gpByCol: {},
      columns: { mode: "qty", values: [...qtys] },
      extras: {},
      scoreNote: "",
      actualW: null,
      actualL: null,
      band: false,
      padSheet: { ...d.padSheet, mode: "manual" },
      orderSheets: [pieceSheet(piece.stockSheet)],
      twoSheets: piece.twoSheets,
      boardSupplied: piece.boardSupplied,
      print: piece.print ?? d.print,
      machines: {
        aopack: piece.machine === "aopack",
        jumbo: piece.machine === "jumbo",
        jumboprint: piece.machine === "jumboprint",
      },
    },
    R,
    ctx,
  );
  return pricedPiece(inputs, ctx);
};
