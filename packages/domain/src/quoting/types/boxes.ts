import type { BoardSpec } from "../../Quote.ts";
import { isRecord, num, numOr } from "../common.ts";
import type { CalcColumn, CalcResult, QuoteEngine, QuotingContext, SpecDraft } from "../types.ts";
import { type BoxGeometry, calcBoxes } from "./boxes/calc.ts";
import { fluteNotListed } from "./boxes/geometry.ts";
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

/** The boxes rate table in use: saved values merged over the placeholders. */
export const boxesRatesOf = (ctx: QuotingContext): BoxesRates =>
  boxesRates(ctx.savedRates(BOXES_RATES_KEY));

const boxEngine = ({
  id,
  ...rest
}: { readonly id: BoxStyleId } & Pick<
  QuoteEngine<BoxesInputs>,
  "title" | "sub" | "order" | "unit"
> &
  Partial<QuoteEngine<BoxesInputs>>): QuoteEngine<BoxesInputs> => ({
  id,
  group: "Boxes",
  ratesKey: BOXES_RATES_KEY,
  columnModes: ["qty", "sqft"],
  defaults: (ctx) => normalizeBoxes(id, boxDefaults(id, ctx), boxesRatesOf(ctx), ctx),
  normalize: (raw, ctx) => normalizeBoxes(id, raw, boxesRatesOf(ctx), ctx),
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
  ...rest,
});

export const slottedEngine = boxEngine({
  id: "slotted",
  title: "Slotted boxes",
  sub: "RSC, HSC, FOL and sleeves",
  order: 10,
  unit: "boxes",
});
export const padEngine = boxEngine({
  id: "pad",
  title: "Pads",
  sub: "Cut from a stock or custom sheet, or from a roll",
  order: 20,
  unit: "pads",
  atTodaysRates: rollPadAtTodaysRates,
});
export const trayEngine = boxEngine({
  id: "tray",
  title: "Trays",
  sub: "Scored and slotted, shipped flat. Roll-over trays are under Die cut",
  order: 30,
  unit: "trays",
});
export const wrapEngine = boxEngine({
  id: "wrap",
  title: "5-panel wraps",
  sub: "Shipped flat",
  order: 40,
  unit: "wraps",
});
export const specialtyEngine = boxEngine({
  id: "specialty",
  title: "Specialty boxes",
  sub: "Two-piece, FOL top with RSC bottom, manual blank",
  order: 50,
  unit: "boxes",
  columnModes: ["sqft", "qty"],
});
export const diecutEngine = boxEngine({
  id: "diecut",
  title: "Die cut",
  sub: "Rotary, Jumbo, flatbed or handfed; mailers and roll-over trays",
  order: 60,
  group: "Die cut",
  unit: "pieces",
});

/**
 * A flat piece cut to a typed blank, W (across the flutes) × L: a layer of a laminated product
 * quoted by its blank size (an octagon, a laminated sheet).
 */
export interface FlatPiece {
  readonly board: BoardSpec;
  /** Inches. */
  readonly W: number;
  readonly L: number;
  /** The one machine it runs on; none for a sheet bought to size and only laminated. */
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

/** One slotted piece of a laminated box: L, W and D are inside sizes. */
export interface SlottedPiece extends FlatPiece {
  readonly machine: Exclude<FlatPiece["machine"], "none">;
  readonly flaps: FlapStyle;
  readonly D: number;
  readonly glueTab?: number | undefined;
  /** Hand holes are cut in it (the boxes rates' extra, on the Jumbo). */
  readonly handHoles?: boolean | undefined;
}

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
  if (!isRecord(raw)) return null;
  const w = numOr(raw.w, 0);
  const l = numOr(raw.l, 0);
  return w > 0 && l > 0 ? { w, l } : null;
};

/** The sheet a piece is ordered on: its stock sheet at the blanks that fit, else its blank. */
const pieceSheet = (sheet: PieceStockSheet | null | undefined): BoxOrderLine =>
  sheet
    ? { auto: false, stock: true, sheetW: sheet.w, sheetL: sheet.l, up: 1, oversPct: null }
    : { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null };

/** Nearest 0.0001 in; money takes `r4`. */
const size4 = (v: number) => Math.round(num(v) * 10000) / 10000;

/** At cost, for these quantities. */
const atCost = (qtys: ReadonlyArray<number>) => ({
  gpPct: 0,
  gpByCol: {},
  columns: { mode: "qty", values: [...qtys] },
});

/** A piece priced at each quantity at cost; `own` is what its style of box adds. */
const pricePiece = (
  style: "slotted" | "pad",
  piece: FlatPiece,
  own: Partial<BoxesInputs>,
  qtys: ReadonlyArray<number>,
  ctx: QuotingContext,
): PricedPiece => {
  const d = boxDefaults(style, ctx);
  const raw = {
    ...d,
    ...own,
    board: piece.board,
    msfOverride: piece.msfOverride ?? null,
    L: size4(piece.L),
    W: size4(piece.W),
    ...atCost(qtys),
    scoreNote: "",
    actualW: null,
    actualL: null,
    orderSheets: [pieceSheet(piece.stockSheet)],
    twoSheets: piece.twoSheets,
    boardSupplied: piece.boardSupplied,
    print: piece.print ?? d.print,
    machines: {
      ...(style === "slotted" ? { gluing: false } : {}),
      aopack: piece.machine === "aopack",
      jumbo: piece.machine === "jumbo",
      jumboprint: piece.machine === "jumboprint",
    },
  };
  return pricedPiece(normalizeBoxes(style, raw, boxesRatesOf(ctx), ctx), ctx);
};

const pricedPiece = (inputs: BoxesInputs, ctx: QuotingContext): PricedPiece => {
  const R = boxesRatesOf(ctx);
  // A piece of a laminated product is not what ships: no worked-out pallet for it.
  const { result, geometry } = calcBoxes(inputs, R, ctx, { plain: true, part: true });
  return {
    inputs,
    result,
    columns: result.columns,
    geometry,
    toSpec: (column) => boxesToSpec(inputs, column, R, ctx, { autoPallet: false }),
  };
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
 * Prices one slotted piece at each quantity: no gluing, no margin, no near breaks. Pass the
 * quantities already grossed up for spoilage. A column's `costPerPc` is the piece cost; its
 * `values.material` and `values.printAdd` split out board and the print add-on.
 */
export const priceSlottedPiece = (
  piece: SlottedPiece | BoxesInputs,
  qtys: ReadonlyArray<number>,
  ctx: QuotingContext,
): PricedPiece =>
  "style" in piece
    ? pricedPiece(
        normalizeBoxes("slotted", { ...piece, ...atCost(qtys) }, boxesRatesOf(ctx), ctx),
        ctx,
      )
    : pricePiece(
        "slotted",
        piece,
        {
          flaps: piece.flaps,
          dimsAre: "ID",
          D: size4(piece.D),
          glueTab: piece.glueTab ?? 1.625,
          extras: piece.handHoles ? { handholes: true } : {},
        },
        qtys,
        ctx,
      );

/** The same for a flat piece, priced as a pad cut one up from a sheet the blank's size. */
export const priceFlatPiece = (
  piece: FlatPiece,
  qtys: ReadonlyArray<number>,
  ctx: QuotingContext,
): PricedPiece =>
  pricePiece(
    "pad",
    piece,
    {
      D: 0,
      glueTab: 0,
      extras: {},
      band: false,
      padSheet: { ...boxDefaults("pad", ctx).padSheet, mode: "manual" },
    },
    qtys,
    ctx,
  );
