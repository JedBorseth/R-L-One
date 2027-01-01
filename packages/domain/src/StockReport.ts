import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, Code, IsoDate, RowId } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import {
  finishedCoverShows,
  finishedCoverStates,
  materialKinds,
  materialStockShows,
  materialValuationIncludes,
} from "./literals.ts";
import {
  DatedLaterField,
  NoCostField,
  NoCostFilter,
  PartRangeFields,
  StockCategory,
  StyleField,
} from "./Stock.ts";
import { USAGE_BASIS_WEEKS, weeksOfCover } from "./StockBoardCover.ts";

/**
 * The stock reports people use (go-live questionnaire R1): material stock list, material and
 * finished parts stock valuations, minimum stock list, customer stock status and customer
 * stock retention. Read-only queries over parts, pallets, the movement ledger, open jobs and
 * open orders.
 */

/** Material parts: board sheets, chipboard rolls and other bought-in items. */
export const MaterialKind = Schema.Literals(materialKinds);
export type MaterialKind = typeof MaterialKind.Type;

/**
 * How stock is valued. Every pallet carries the unit cost it was received, booked or
 * adjusted at; valuations multiply each pallet's quantity by that cost (the go-live
 * questionnaire left the month-end method open, A17, so the reports use the cost already
 * held and say so).
 */
export const STOCK_VALUATION_BASIS =
  "Valued at each pallet's own unit cost: what it was received, booked or adjusted at. Stock counts from the date on its receipt, BOL, issue or adjustment, not the day it was keyed.";

/** The most lines a report returns; its totals and counts still cover every line. */
export const STOCK_REPORT_LIMIT = 5000;

/** Figures of a valuation over every line that matches, however many `lines` holds. */
const ValuationTotals = {
  totalValue: Schema.Number,
  /** Every line that matches; more than `lines` holds once past `STOCK_REPORT_LIMIT`. */
  lineCount: Schema.Int,
  /** Of the lines, those holding stock at no cost (`noCostQty`). */
  noCostLines: Schema.Int,
  ...DatedLaterField,
};

// Material stock list (PCKp015) ---------------------------------------------------------

/** Which material parts the list shows. */
export const MaterialStockShow = Schema.Literals(materialStockShows);
export type MaterialStockShow = typeof MaterialStockShow.Type;

export class MaterialStockLine extends Schema.Class<MaterialStockLine>("MaterialStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: MaterialKind,
  /** The part's stock category (stock sheets, rolls, trim, custom sheets or other). */
  category: StockCategory,
  description: Schema.String,
  grade: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  physical: Schema.Number,
  allocated: Schema.Number,
  free: Schema.Number,
  /** Sheets that came in other than ordered: in stock, but not counted for any job. */
  setAside: Schema.Number,
  onOrder: Schema.Number,
  /**
   * What open jobs still need, less what was issued: sheets of board, bought for the job too, pounds of a roll, or the
   * components of kits.
   */
  required: Schema.Number,
  /**
   * What is free or on order for stock, less what is required and not held or on order for its job:
   * `physical - setAside + onOrder - required`, unless a job has more than it needs. Negative = short.
   */
  available: Schema.Number,
  minStock: Schema.Number,
}) {}

// Valuations (PCKp017, PCKp016) ---------------------------------------------------------

/** `stock` = stock sheets only, `bespoke` = custom sheets (board bought for one job) only. */
export const MaterialValuationInclude = Schema.Literals(materialValuationIncludes);
export type MaterialValuationInclude = typeof MaterialValuationInclude.Type;

/** A pallet's quantity and value at the valuation date. */
export class ValuedPallet extends Schema.Class<ValuedPallet>("ValuedPallet")({
  palletId: RowId,
  locationCode: Schema.String,
  reference: Schema.String,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  value: Schema.Number,
}) {}

export class MaterialValuationLine extends Schema.Class<MaterialValuationLine>(
  "MaterialValuationLine",
)({
  partId: RowId,
  partNo: Schema.String,
  kind: MaterialKind,
  description: Schema.String,
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  quantity: Schema.Number,
  /** `value / quantity`. */
  averageCost: Schema.Number,
  value: Schema.Number,
  ...NoCostField,
  /** The pallets behind the line; empty unless the detailed report was asked for. */
  pallets: Schema.Array(ValuedPallet),
}) {}

export class MaterialStockValuation extends Schema.Class<MaterialStockValuation>(
  "MaterialStockValuation",
)({
  asAt: IsoDate,
  basis: Schema.String,
  lines: Schema.Array(MaterialValuationLine),
  ...ValuationTotals,
}) {}

export class FinishedValuationLine extends Schema.Class<FinishedValuationLine>(
  "FinishedValuationLine",
)({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  quantity: Schema.Number,
  averageCost: Schema.Number,
  value: Schema.Number,
  ...NoCostField,
  /** Day of the part's last stock movement on or before the valuation date. */
  lastMovementOn: Schema.NullOr(IsoDate),
}) {}

export class FinishedStockValuation extends Schema.Class<FinishedStockValuation>(
  "FinishedStockValuation",
)({
  asAt: IsoDate,
  basis: Schema.String,
  lines: Schema.Array(FinishedValuationLine),
  ...ValuationTotals,
}) {}

// Customer stock status (PCKp052) -------------------------------------------------------

export class CustomerStockOrder extends Schema.Class<CustomerStockOrder>("CustomerStockOrder")({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerPo: Schema.String,
  dueOn: IsoDate,
  outstanding: Schema.Number,
}) {}

export class CustomerStockStatusLine extends Schema.Class<CustomerStockStatusLine>(
  "CustomerStockStatusLine",
)({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  physical: Schema.Number,
  allocated: Schema.Number,
  free: Schema.Number,
  /** Still to make on open jobs for the part (job quantity less booked to stock). */
  inProduction: Schema.Number,
  /** Outstanding quantity of open order lines. */
  ordered: Schema.Number,
  /** `physical - ordered`; negative = the orders need more than is in stock. */
  balance: Schema.Number,
  nextDueOn: Schema.NullOr(IsoDate),
  orders: Schema.Array(CustomerStockOrder),
}) {}

// Customer stock retention (PCKp043) ----------------------------------------------------

/** A pallet of customer stock and how long it has been held. */
export class RetainedPallet extends Schema.Class<RetainedPallet>("RetainedPallet")({
  palletId: RowId,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  locationCode: Schema.String,
  reference: Schema.String,
  worksOrderNo: Schema.NullOr(Schema.Int),
  bookedOn: IsoDate,
  ageDays: Schema.Int,
  /**
   * It was already in stock when the stock came over from the old system, which gave no date for
   * it: `bookedOn` is the day it came over, and it is at least `ageDays` old.
   */
  sinceImport: Schema.Boolean,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  value: Schema.Number,
}) {}

// Finished stock cover ------------------------------------------------------------------

/** `review` (default) = items under their minimum, due to re-order or over their maximum. */
export const FinishedCoverShow = Schema.Literals(finishedCoverShows);
export type FinishedCoverShow = typeof FinishedCoverShow.Type;

export const FinishedCoverState = Schema.Literals(finishedCoverStates);
export type FinishedCoverState = typeof FinishedCoverState.Type;

/** Free stock, what is bought for stock and what stock jobs are still to make. */
export interface FinishedCoverFigures {
  readonly free: number;
  readonly onOrder: number;
  readonly toMake: number;
  readonly minStock: number;
  readonly reorderLevel: number;
  readonly maxStock: number | null;
  /** Used a week over `USAGE_BASIS_WEEKS`. */
  readonly perWeek13: number;
}

/**
 * Where a stocked item stands. Available is free stock plus what is coming for stock; cover is how
 * many weeks it lasts at the 13-week usage, as for stock sheets. The most to make tops an item due
 * to be made up to its maximum, or without one to the higher of its minimum and re-order level.
 */
export const finishedCover = (
  line: FinishedCoverFigures,
): {
  readonly available: number;
  readonly weeksOfCover: number | null;
  readonly state: FinishedCoverState;
  readonly suggestedQty: number;
} => {
  const available = Math.round((line.free + line.onOrder + line.toMake) * 100) / 100;
  const state =
    line.minStock > 0 && available < line.minStock
      ? "below_min"
      : line.reorderLevel > 0 && available <= line.reorderLevel
        ? "reorder"
        : line.maxStock !== null && available > line.maxStock
          ? "over_max"
          : "ok";
  const target = line.maxStock ?? Math.max(line.minStock, line.reorderLevel);
  return {
    available,
    weeksOfCover: weeksOfCover(available, line.perWeek13),
    state,
    suggestedQty:
      state === "below_min" || state === "reorder" ? Math.max(0, Math.ceil(target - available)) : 0,
  };
};

export const FINISHED_COVER_BASIS = `Usage is what shipped on BOLs or went into kits, all versions of the item together. Cover is by the last ${USAGE_BASIS_WEEKS} weeks.`;

/** A stocked item's usage, cover and levels; every version of the item counts together. */
export class FinishedCoverLine extends Schema.Class<FinishedCoverLine>("FinishedCoverLine")({
  /** The version the levels are set on, else the newest with stock. */
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  free: Schema.Number,
  /** On order from suppliers for stock. */
  onOrder: Schema.Number,
  /** Still to make on open stock jobs. */
  toMake: Schema.Number,
  available: Schema.Number,
  /** Used a week over the last 4, 13 and 52 weeks, or the history there is. */
  perWeek4: Schema.Number,
  perWeek13: Schema.Number,
  perWeek52: Schema.Number,
  /** Null when nothing was used. */
  weeksOfCover: Schema.NullOr(Schema.Number),
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  maxStock: Schema.NullOr(Schema.Number),
  state: FinishedCoverState,
  /** To make now; 0 when not due. */
  suggestedQty: Schema.Number,
}) {}

/** Stock reports. */
export class StockReportRpcs extends RpcGroup.make(
  Rpc.make("materialStockList", {
    payload: {
      /** `held` (default) = stock, on order or required; `required` = open job needs only. */
      show: Schema.optionalKey(MaterialStockShow),
      kind: Schema.optionalKey(MaterialKind),
      /** Only stock sheets (stock-size board). */
      stockBoardOnly: Schema.optionalKey(Schema.Boolean),
      /** Part number or description contains. */
      search: Schema.optionalKey(Schema.String),
      ...PartRangeFields,
    },
    success: Schema.Array(MaterialStockLine),
  }),
  Rpc.make("materialStockValuation", {
    payload: {
      /** End of this day; defaults to today. */
      asAt: Schema.optionalKey(IsoDate),
      kind: Schema.optionalKey(MaterialKind),
      include: Schema.optionalKey(MaterialValuationInclude),
      /** List each part's pallets. */
      detailed: Schema.optionalKey(Schema.Boolean),
      ...NoCostFilter,
      ...PartRangeFields,
    },
    success: MaterialStockValuation,
  }),
  Rpc.make("finishedStockValuation", {
    payload: {
      asAt: Schema.optionalKey(IsoDate),
      customerCode: Schema.optionalKey(AccountCode),
      locationCode: Schema.optionalKey(Code),
      ...NoCostFilter,
      ...PartRangeFields,
      ...StyleField,
    },
    success: FinishedStockValuation,
  }),
  Rpc.make("customerStockStatus", {
    payload: {
      customerCode: Schema.optionalKey(AccountCode),
      /** Only parts with open orders. */
      orderedOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(CustomerStockStatusLine),
  }),
  Rpc.make("customerStockRetention", {
    payload: {
      /** Pallets booked on or before this day; defaults to 90 days ago. */
      bookedBefore: Schema.optionalKey(IsoDate),
      customerCode: Schema.optionalKey(AccountCode),
      ...PartRangeFields,
      ...StyleField,
    },
    success: Schema.Array(RetainedPallet),
  }),
  /** Finished items with usage, weeks of cover, minimum and maximum: what to make for stock. */
  Rpc.make("finishedStockCover", {
    payload: {
      show: Schema.optionalKey(FinishedCoverShow),
      customerCode: Schema.optionalKey(AccountCode),
      ...PartRangeFields,
      ...StyleField,
    },
    success: Schema.Array(FinishedCoverLine),
  }),
).middleware(Authentication) {}
