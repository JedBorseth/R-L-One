import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  IsoDate,
  NonNegative,
  NotFound,
  PositiveInt,
  RowId,
  ValidationFailed,
  within,
} from "./Common.ts";
import { BoardSupplierOption, PurchaseOrder } from "./Purchasing.ts";
import { StockBoardOrderReview } from "./StockBoardCover.ts";
import { PurchaseRefusals } from "./Surprising.ts";

/**
 * Board stock (OrderlineBOX `PCKm007`, with `PCKp042`'s minimum stock rule): the stock sheet sizes
 * RL keeps for any job, and the board POs that top them back up. Nothing is ordered until a buyer
 * ticks the sizes and raises the POs.
 */

/**
 * `below_min` = available is under its minimum, or under 0: open jobs need more than there is;
 * `reorder` = at or under its re-order level but not its minimum; `ok` otherwise (and every size
 * with neither set).
 */
export const StockBoardLevel = Schema.Literals(["below_min", "reorder", "ok"]);
export type StockBoardLevel = typeof StockBoardLevel.Type;

/**
 * What stands against the minimum: without the sheets jobs are to have bought for them, which Board
 * to order buys.
 */
export const stockBoardForStock = (
  line: Pick<StockBoardLine, "available" | "toBuyForJobs">,
): number => line.available + (line.toBuyForJobs ?? 0);

type LevelFigures = Pick<StockBoardLine, "available" | "minStock" | "reorderLevel">;

/**
 * Back up to its re-order level or minimum, whichever is higher; at least one sheet when it is due
 * a re-order, none when not.
 */
export const stockBoardReorderSheets = (line: LevelFigures): number => {
  const level = stockBoardLevel(line);
  if (level === "ok") return 0;
  const target = Math.max(line.minStock, line.reorderLevel);
  return Math.max(1, Math.ceil(target - line.available - 1e-9));
};

/**
 * Rounded up to whole sheets, or to whole bundles when the size has a bundle (`orderMultiple`). 0
 * for no MSF.
 */
export const stockBoardSheetsForMsf = (
  msf: number,
  sheetFt2: number,
  orderMultiple: number | null = null,
): number => {
  if (!(msf > 0) || !(sheetFt2 > 0)) return 0;
  const sheets = Math.ceil((msf * 1000) / sheetFt2 - 1e-6);
  const bundle = orderMultiple !== null && orderMultiple > 1 ? orderMultiple : 1;
  return Math.max(bundle, Math.ceil(sheets / bundle - 1e-9) * bundle);
};

export const stockBoardLevel = (line: LevelFigures): StockBoardLevel =>
  line.available < 0 || (line.minStock > 0 && line.available < line.minStock)
    ? "below_min"
    : line.reorderLevel > 0 && line.available <= line.reorderLevel
      ? "reorder"
      : "ok";

/**
 * Sheets issued to jobs (less any returned) a week over each window, or over the history RL One has
 * when that is shorter.
 */
export const StockBoardUsage = Schema.Struct({
  sheetsPerWeek4: Schema.Number,
  sheetsPerWeek13: Schema.Number,
  sheetsPerWeek52: Schema.Number,
  /** Since the first board was issued in RL One, up to 52. */
  historyWeeks: Schema.Number,
  /** What cover and suggestions go by: the 13-week figure. */
  weeklySheets: Schema.Number,
  /** Of `available` at `weeklySheets`; null when nothing is used. */
  weeksOfCover: Schema.NullOr(Schema.Number),
});

/** A grade at one sheet size. */
export class StockBoardLine extends Schema.Class<StockBoardLine>("StockBoardLine")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** Kept in stock for any job; false = board bought for one job. */
  isStockBoard: Schema.Boolean,
  active: Schema.Boolean,
  materialId: RowId,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Edge crush test, lb/in, and Mullen burst test, lb/in². */
  ect: Schema.NullOr(Schema.Int),
  burstLbs: Schema.NullOr(Schema.Int),
  /** Deckle and chop. */
  width16ths: Schema.Int,
  length16ths: Schema.Int,
  sheetFt2: Schema.Number,
  /** On every open pallet, but those set aside. */
  onHand: Schema.Number,
  /** Came in other than ordered: there, but for no job until somebody accepts them. */
  setAside: Schema.optionalKey(Schema.Number),
  /** On pallets held for a job. */
  allocated: Schema.Number,
  /** For a job or for stock. */
  onOrder: Schema.Number,
  /** By open jobs and not yet issued: cut from it, or for a custom size bought for them. */
  required: Schema.Number,
  /**
   * Free or on order for stock, less what open jobs still need with nothing held or on order for
   * them. Below 0, jobs are short of it. The same figure as Board to order's.
   */
  available: Schema.Number,
  /**
   * Of a custom size, for jobs: off `available`, and bought on Board to order, not here. The
   * minimum is checked without them (`stockBoardForStock`).
   */
  toBuyForJobs: Schema.optionalKey(Schema.Number),
  /** The jobs its free sheets are promised to when they are short, first promised first. */
  shortFor: Schema.optionalKey(
    Schema.Array(Schema.Struct({ woNo: Schema.Int, sheets: Schema.Number })),
  ),
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  level: StockBoardLevel,
  /** `stockBoardReorderSheets`. */
  reorderSheets: Schema.Int,
  /** Of one sheet; null for staff without `costs.view`. */
  sheetCost: Schema.NullOr(Schema.Number),
  /**
   * That sell the grade, with their price for `reorderSheets`. Empty for staff without
   * `costs.view`.
   */
  suppliers: Schema.Array(BoardSupplierOption),
  /**
   * The one this size was last ordered from when it still sells the grade, else the cheapest for
   * `reorderSheets`; null when none sells it.
   */
  supplierCode: Schema.NullOr(Schema.String),
  lastOrderedOn: Schema.NullOr(IsoDate),
  /** Null if never ordered, or without `costs.view`. */
  lastPricePerMsf: Schema.NullOr(Schema.Number),
  /** That PO's. */
  lastCurrencyCode: Schema.NullOr(Schema.String),
  lastExchangeRate: Schema.NullOr(Schema.Number),
  usage: StockBoardUsage,
  /** Null = its supplier's, else 4 and 8. */
  ownCoverWeeks: Schema.NullOr(Schema.Number),
  ownMaxCoverWeeks: Schema.NullOr(Schema.Number),
  /** In a bundle or pallet, which suggestions round up to; null = whole sheets. */
  orderMultiple: Schema.NullOr(Schema.Int),
  /** With the proposed supplier. */
  leadDays: Schema.Int,
  coverWeeks: Schema.Number,
  maxCoverWeeks: Schema.Number,
  /**
   * To cover the lead time plus the target weeks at the size's usage, rounded up to a bundle; null
   * with no usage.
   */
  suggestedSheets: Schema.NullOr(Schema.Int),
  /** Worked out from usage; null with no usage. */
  suggestedMinStock: Schema.NullOr(Schema.Int),
  suggestedReorderLevel: Schema.NullOr(Schema.Int),
  /**
   * What is usually ordered, which re-ordering the size starts from: the sheets (null = none set)
   * and the supplier (null = the proposed `supplierCode`).
   */
  standardOrderSheets: Schema.NullOr(Schema.Int),
  standardOrderSupplierCode: Schema.NullOr(Schema.String),
}) {}

export const StockBoardReviewLine = Schema.Struct({
  partId: RowId,
  supplierCode: AccountCode,
  /** 0 while the buyer has not entered any. */
  quantity: Schema.Int.check(within("quantity")).check(Schema.isGreaterThanOrEqualTo(0)),
  /** Typed over the supplier's price. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
});
export type StockBoardReviewLine = typeof StockBoardReviewLine.Type;

const CoverWeeks = Schema.NullOr(NonNegative.check(Schema.isLessThanOrEqualTo(104)));

export const StockBoardReorderLine = Schema.Struct({
  partId: RowId,
  supplierCode: AccountCode,
  quantity: PositiveInt.check(atMost("quantity")),
  /** Defaults to the supplier's for the area ordered. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults as any PO line's: today plus the purchase lead time, else none. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type StockBoardReorderLine = typeof StockBoardReorderLine.Type;

export class StockBoardRpcs extends RpcGroup.make(
  Rpc.make("listStockBoard", {
    payload: {
      /** Also board bought for one job. */
      includeJobBoard: Schema.optionalKey(Schema.Boolean),
      includeInactive: Schema.optionalKey(Schema.Boolean),
      /** Only sizes due a re-order. */
      toReorderOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(StockBoardLine),
  }),
  /**
   * One PO per supplier from the board series, each line to general stock. Refuses a part that is
   * not stock board, or a supplier that does not sell its grade.
   */
  Rpc.make("raiseStockBoardPurchaseOrders", {
    payload: {
      lines: Schema.Array(StockBoardReorderLine).check(Schema.isMinLength(1)),
      notes: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union(PurchaseRefusals),
  }),
  /**
   * Orders nothing. With `poNo`, the PO's other board lines count to its total and every line must
   * be to its supplier. Money is blank without `costs.view`.
   */
  Rpc.make("reviewStockBoardOrder", {
    payload: {
      lines: Schema.Array(StockBoardReviewLine),
      poNo: Schema.optionalKey(PositiveInt),
    },
    success: StockBoardOrderReview,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * A field left out stays as it is. Null weeks = the supplier's, null bundle or standard sheets =
   * none, null standard supplier = the usual one; one given must sell the grade.
   */
  Rpc.make("setStockBoardSettings", {
    payload: {
      partId: RowId,
      minStock: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
      reorderLevel: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
      coverWeeks: Schema.optionalKey(CoverWeeks),
      maxCoverWeeks: Schema.optionalKey(CoverWeeks),
      orderMultiple: Schema.optionalKey(Schema.NullOr(PositiveInt.check(atMost("quantity")))),
      standardOrderSheets: Schema.optionalKey(Schema.NullOr(PositiveInt.check(atMost("quantity")))),
      standardOrderSupplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
    },
    success: StockBoardLine,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
).middleware(Authentication) {}
