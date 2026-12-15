import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, Code, IsoDate, RowId, ValidationFailed } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import {
  PurchaseOrderBookLine,
  PurchaseOrderCategory,
  PurchaseOrderLineSort,
  PurchaseOrderType,
} from "./Purchasing.ts";
import { SalesOrderType } from "./SalesOrder.ts";

/**
 * The order book reports: every row the report covers, without paging, for a screen that
 * prints and downloads them as CSV.
 *
 * - `outstandingOrdersReport` serves Outstanding Orders (OrderlineBOX `PCKp050`) and
 *   Outstanding Orders by Customer (`SOPp022`): open sales order lines with quantity left to
 *   despatch, with the customer's name, the part's free finished stock and, when asked, each
 *   job's routing.
 * - `purchaseOrderReport` serves Outstanding P/Orders (`PCKp025`) and P/Orders by Supplier
 *   (`PCKp040`): PO lines over an order or due date range, as the PO order book returns them.
 */

/** The most rows a report returns; a report this long needs narrower filters. */
export const ORDER_REPORT_LIMIT = 5000;

/** The longest date range a purchase order report covers when it is not outstanding only. */
export const PURCHASE_ORDER_REPORT_MAX_DAYS = 366;

/** How outstanding order lines sort: by due date or by order date. */
export const OutstandingOrderSort = Schema.Literals(["due", "ordered"]);
export type OutstandingOrderSort = typeof OutstandingOrderSort.Type;

export const OutstandingOrdersInput = Schema.Struct({
  /** Due date range, inclusive. */
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Order date range, inclusive. */
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  /** Customer account code range, inclusive (OrderlineBOX `customer` to `customer_to`). */
  customerFrom: Schema.optionalKey(AccountCode),
  customerTo: Schema.optionalKey(AccountCode),
  /** Only lines that have had some despatched (`part_despatched_only`). */
  partDespatchedOnly: Schema.optionalKey(Schema.Boolean),
  /** Return each line's job routing (`print_routing`). */
  includeRouting: Schema.optionalKey(Schema.Boolean),
  /** Default `due`; ties sort by customer, order and line. */
  sortBy: Schema.optionalKey(OutstandingOrderSort),
});
export type OutstandingOrdersInput = typeof OutstandingOrdersInput.Type;

/** One step of a job's routing, as the outstanding orders report prints it. */
export const OutstandingRoutingStep = Schema.Struct({
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: Schema.NullOr(IsoDate),
  bookedQty: Schema.Number,
  complete: Schema.Boolean,
});
export type OutstandingRoutingStep = typeof OutstandingRoutingStep.Type;

/** An open sales order line with quantity still to despatch. */
export const OutstandingOrderLine = Schema.Struct({
  lineId: RowId,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  orderDate: IsoDate,
  dueOn: IsoDate,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The line's customer PO, else the order's. */
  customerPo: Schema.String,
  orderType: SalesOrderType,
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  outstandingQty: Schema.Number,
  /** Selling price per `priceUnitCode`; `null` for staff without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** The outstanding quantity's share of the line value; `null` without `prices.view`. */
  outstandingValue: Schema.NullOr(Schema.Number),
  /** The part's finished stock not held for a job or kit (stock − allocated), now. */
  freeStock: Schema.Number,
  worksOrderNo: Schema.NullOr(Schema.Int),
  worksOrderStatus: Schema.NullOr(Schema.String),
  /** The job's operations in sequence; empty unless `includeRouting` was asked. */
  routing: Schema.Array(OutstandingRoutingStep),
});
export type OutstandingOrderLine = typeof OutstandingOrderLine.Type;

/** Which date a purchase order report's range and sort apply to. */
export const PurchaseOrderReportInput = Schema.Struct({
  /** `ordered`: the PO's order date (P/Orders by Supplier); `due`: the line's due date. */
  dateBasis: PurchaseOrderLineSort,
  /**
   * Inclusive range on `dateBasis`. Both are required unless `outstandingOnly`, and then at
   * most `PURCHASE_ORDER_REPORT_MAX_DAYS` apart.
   */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  supplierCode: Schema.optionalKey(AccountCode),
  type: Schema.optionalKey(PurchaseOrderType),
  category: Schema.optionalKey(PurchaseOrderCategory),
  /** Only open and part-received lines. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
});
export type PurchaseOrderReportInput = typeof PurchaseOrderReportInput.Type;

export class OrderReportRpcs extends RpcGroup.make(
  Rpc.make("outstandingOrdersReport", {
    payload: OutstandingOrdersInput,
    success: Schema.Array(OutstandingOrderLine),
    error: ValidationFailed,
  }),
  Rpc.make("purchaseOrderReport", {
    payload: PurchaseOrderReportInput,
    success: Schema.Array(PurchaseOrderBookLine),
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
