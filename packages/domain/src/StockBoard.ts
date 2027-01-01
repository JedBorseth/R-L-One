import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { BoardSupplierOption, PurchaseOrder } from "./Purchasing.ts";
import { StockBoardOrderReview } from "./StockBoardCover.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Board stock (OrderlineBOX `PCKm007` Maintain Stock Board, with `PCKp042`'s minimum stock
 * rule): the stock sheet sizes RL keeps for any job, apart from finished goods and other
 * stocked items, each against its minimum and re-order level, and the board POs that top them
 * back up. Nothing is ordered until a buyer ticks the sizes and raises the POs.
 */

/**
 * How a size stands: `below_min` = available is under its minimum, or under 0: open jobs need
 * more than there is; `reorder` = at or under its re-order level but not its minimum; `ok` otherwise
 * (and every size with neither set).
 */
export const StockBoardLevel = Schema.Literals(["below_min", "reorder", "ok"]);
export type StockBoardLevel = typeof StockBoardLevel.Type;

/**
 * What of a size's `available` stands against its minimum, and is short for jobs cut from stock:
 * without the sheets jobs are to have bought for them, which Board to order buys.
 */
export const stockBoardForStock = (line: {
  readonly available: number;
  readonly toBuyForJobs?: number;
}): number => line.available + (line.toBuyForJobs ?? 0);

/**
 * The sheets to order for a size: back up to its re-order level or minimum, whichever is
 * higher, from what is available; at least one sheet when it is due a re-order, none when not.
 */
export const stockBoardReorderSheets = (line: {
  readonly available: number;
  readonly minStock: number;
  readonly reorderLevel: number;
}): number => {
  const level = stockBoardLevel(line);
  if (level === "ok") return 0;
  const target = Math.max(line.minStock, line.reorderLevel);
  return Math.max(1, Math.ceil(target - line.available - 1e-9));
};

/**
 * The sheets to order for `msf` thousand square feet of a sheet of `sheetFt2`: enough sheets
 * to reach it, rounded up to whole sheets, or to whole bundles when the size has a bundle
 * (`orderMultiple`). 0 for no MSF.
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

/** `StockBoardLevel` of a size, as the server and the screen work it out. */
export const stockBoardLevel = (line: {
  readonly available: number;
  readonly minStock: number;
  readonly reorderLevel: number;
}): StockBoardLevel =>
  line.available < 0 || (line.minStock > 0 && line.available < line.minStock)
    ? "below_min"
    : line.reorderLevel > 0 && line.available <= line.reorderLevel
      ? "reorder"
      : "ok";

/**
 * How fast a size is used: sheets issued to jobs (less any returned) a week over the last 4, 13
 * and 52 weeks, each over the history RL One has when that is shorter than the window.
 */
export const StockBoardUsage = Schema.Struct({
  sheetsPerWeek4: Schema.Number,
  sheetsPerWeek13: Schema.Number,
  sheetsPerWeek52: Schema.Number,
  /** Weeks of issue history there is (since the first board was issued in RL One), up to 52. */
  historyWeeks: Schema.Number,
  /** The usage cover and suggestions go by: the 13-week figure. */
  weeklySheets: Schema.Number,
  /** Weeks `available` lasts at `weeklySheets`; null when nothing is used. */
  weeksOfCover: Schema.NullOr(Schema.Number),
});
export type StockBoardUsage = typeof StockBoardUsage.Type;

/** A board part (a grade at one sheet size) with its stock and what re-ordering it would take. */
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
  /** The grade's edge crush test, lb/in, and Mullen burst test, lb/in². */
  ect: Schema.NullOr(Schema.Int),
  burstLbs: Schema.NullOr(Schema.Int),
  /** Sheet width (deckle) and length (chop), sixteenths of an inch. */
  width16ths: Schema.Int,
  length16ths: Schema.Int,
  sheetFt2: Schema.Number,
  /** Sheets on every open pallet, but those set aside. */
  onHand: Schema.Number,
  /** Sheets that came in other than ordered: there, but for no job until somebody accepts them. */
  setAside: Schema.optionalKey(Schema.Number),
  /** Sheets on pallets held for a job. */
  allocated: Schema.Number,
  /** Still to come on open and part-received PO lines, for a job or for stock. */
  onOrder: Schema.Number,
  /** Sheets open jobs still need, not yet issued: cut from it, or for a custom size bought for them. */
  required: Schema.Number,
  /**
   * What is free or on order for stock, less what open jobs still need with nothing held or on
   * order for them. Below 0, jobs are short of it. The same figure as Board to order's.
   */
  available: Schema.Number,
  /**
   * Of a custom size, the sheets jobs are still to have bought for them: off `available`, and
   * bought on Board to order, not here. The minimum is checked without them (`stockBoardForStock`).
   */
  toBuyForJobs: Schema.optionalKey(Schema.Number),
  /** When jobs cut from it are short: the jobs its free sheets are promised to, first promised first. */
  shortFor: Schema.optionalKey(
    Schema.Array(Schema.Struct({ woNo: Schema.Int, sheets: Schema.Number })),
  ),
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  level: StockBoardLevel,
  /** Sheets to order to get back to the re-order level or minimum; 0 when not due. */
  reorderSheets: Schema.Int,
  /** Cost of one sheet; null for staff without `costs.view`. */
  sheetCost: Schema.NullOr(Schema.Number),
  /**
   * Suppliers that sell the grade, with their price for `reorderSheets`. Empty for staff
   * without `costs.view`.
   */
  suppliers: Schema.Array(BoardSupplierOption),
  /**
   * The supplier proposed: the one this size was last ordered from when it still sells the
   * grade, else the cheapest for `reorderSheets`; null when no supplier sells it.
   */
  supplierCode: Schema.NullOr(Schema.String),
  /** When the size was last ordered, if ever. */
  lastOrderedOn: Schema.NullOr(IsoDate),
  /** Price per MSF on the last board PO line for the size; null if none, or without `costs.view`. */
  lastPricePerMsf: Schema.NullOr(Schema.Number),
  /** The currency of that PO, with its rate if it has one. */
  lastCurrencyCode: Schema.NullOr(Schema.String),
  lastExchangeRate: Schema.NullOr(Schema.Number),
  usage: StockBoardUsage,
  /** The size's own target and maximum weeks of cover; null = its supplier's, else 4 and 8. */
  ownCoverWeeks: Schema.NullOr(Schema.Number),
  ownMaxCoverWeeks: Schema.NullOr(Schema.Number),
  /** Sheets in a bundle or pallet, which suggestions round up to; null = whole sheets. */
  orderMultiple: Schema.NullOr(Schema.Int),
  /** With the proposed supplier: its lead time (days) and the weeks of cover in force. */
  leadDays: Schema.Int,
  coverWeeks: Schema.Number,
  maxCoverWeeks: Schema.Number,
  /**
   * Sheets to order to cover the lead time plus the target weeks at the size's usage, rounded
   * up to a bundle; null with no usage.
   */
  suggestedSheets: Schema.NullOr(Schema.Int),
  /** A minimum and re-order level worked out from usage; null with no usage. */
  suggestedMinStock: Schema.NullOr(Schema.Int),
  suggestedReorderLevel: Schema.NullOr(Schema.Int),
  /**
   * The size's standard order: the sheets usually ordered (null = none set) and the supplier
   * it goes to (null = the proposed `supplierCode`). Its MSF and price are worked out from
   * `sheetFt2` and the supplier's prices in `suppliers`. Re-ordering the size starts from it.
   */
  standardOrderSheets: Schema.NullOr(Schema.Int),
  standardOrderSupplierCode: Schema.NullOr(Schema.String),
}) {}

/** A size on an order being reviewed. */
export const StockBoardReviewLine = Schema.Struct({
  partId: RowId,
  supplierCode: AccountCode,
  /** Sheets; 0 while the buyer has not entered any. */
  quantity: Schema.Int.check(within("quantity")).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  /** Typed over the supplier's price per MSF. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
});
export type StockBoardReviewLine = typeof StockBoardReviewLine.Type;

const CoverWeeks = Schema.NullOr(NonNegative.pipe(Schema.check(Schema.isLessThanOrEqualTo(104))));

/** A size a buyer ticked to re-order, as reviewed. */
export const StockBoardReorderLine = Schema.Struct({
  partId: RowId,
  supplierCode: AccountCode,
  /** Sheets. */
  quantity: PositiveInt.check(atMost("quantity")),
  /** Defaults to the supplier's price for the area ordered. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults as any PO line's: today plus the purchase lead time, else none. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type StockBoardReorderLine = typeof StockBoardReorderLine.Type;

/** Board stock: stock sheet sizes against their minimums, and re-ordering them. */
export class StockBoardRpcs extends RpcGroup.make(
  Rpc.make("listStockBoard", {
    payload: {
      /** Also list board bought for one job (not kept in stock). */
      includeJobBoard: Schema.optionalKey(Schema.Boolean),
      includeInactive: Schema.optionalKey(Schema.Boolean),
      /** Only sizes due a re-order (below their minimum or at their re-order level). */
      toReorderOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(StockBoardLine),
  }),
  /**
   * Raise board POs for the sizes a buyer ticked: one PO per supplier from the board series,
   * each line to general stock (for no job). Refuses a part that is not stock board, or a
   * supplier that does not sell its grade.
   */
  Rpc.make("raiseStockBoardPurchaseOrders", {
    payload: {
      lines: Schema.Array(StockBoardReorderLine).pipe(Schema.check(Schema.isMinLength(1))),
      notes: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
  /**
   * Reviews board sheets being ordered, without ordering anything: each size's MSF, the price
   * break it lands in and the next one, weeks of cover now and after, a suggestion from usage
   * beside the next break and the re-order level proposal; each supplier's PO total against its
   * minimum. With `poNo`, the PO's other board lines count to its total and every line must be
   * to its supplier. Money is blank without `costs.view`.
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
   * A stock sheet size's re-order settings: its minimum and re-order level, target and maximum
   * weeks of cover (null = the supplier's), sheets per bundle or pallet (null = none), and its
   * standard order: sheets (null = none) and supplier (null = the usual one), which must sell
   * the grade. A field left out stays as it is.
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
