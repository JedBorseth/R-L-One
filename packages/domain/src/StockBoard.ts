import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { BoardSupplierOption, PurchaseOrder } from "./Purchasing.ts";

/**
 * Board stock (OrderlineBOX `PCKm007` Maintain Stock Board, with `PCKp042`'s minimum stock
 * rule): the stock sheet sizes RL keeps for any job, apart from finished goods and other
 * stocked items, each against its minimum and re-order level, and the board POs that top them
 * back up. Nothing is ordered until a buyer ticks the sizes and raises the POs.
 */

/**
 * How a size stands: `below_min` = available (on hand less allocated, plus on order) is under
 * its minimum; `reorder` = at or under its re-order level but not its minimum; `ok` otherwise
 * (and every size with neither set).
 */
export const StockBoardLevel = Schema.Literals(["below_min", "reorder", "ok"]);
export type StockBoardLevel = typeof StockBoardLevel.Type;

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

/** `StockBoardLevel` of a size, as the server and the screen work it out. */
export const stockBoardLevel = (line: {
  readonly available: number;
  readonly minStock: number;
  readonly reorderLevel: number;
}): StockBoardLevel =>
  line.minStock > 0 && line.available < line.minStock
    ? "below_min"
    : line.reorderLevel > 0 && line.available <= line.reorderLevel
      ? "reorder"
      : "ok";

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
  /** Sheets on every open pallet. */
  onHand: Schema.Number,
  /** Sheets on pallets held for a job. */
  allocated: Schema.Number,
  /** Still to come on open and part-received PO lines. */
  onOrder: Schema.Number,
  /** Sheets open jobs on this stock sheet still need, not yet issued. */
  required: Schema.Number,
  /** On hand less allocated, plus on order: what the minimum is checked against. */
  available: Schema.Number,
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
}) {}

/** A size a buyer ticked to re-order, as reviewed. */
export const StockBoardReorderLine = Schema.Struct({
  partId: RowId,
  supplierCode: AccountCode,
  /** Sheets. */
  quantity: PositiveInt,
  /** Defaults to the supplier's price for the area ordered. */
  pricePerMsf: Schema.optionalKey(NonNegative),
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
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
