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
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import type { Permission } from "./Permissions.ts";
import { WorksOrderStatus } from "./Production.ts";
import { PurchaseOrder } from "./Purchasing.ts";

/**
 * Whose turn it is (docs/quote-to-invoice-gaps.md, "Across every step"): how many things wait
 * at each hand-off from quote to invoice, a job's board, the jobs Planning cannot see, and the
 * bought-in order lines the buyer still has to order.
 */

// ---------------------------------------------------------------------------
// Work queues

export const WorkQueuesInput = Schema.Struct({
  /** "Today" (the caller's business date): what is late is due before it. */
  asOf: IsoDate,
});
export type WorkQueuesInput = typeof WorkQueuesInput.Type;

/**
 * How many things wait at each hand-off. A count is null for staff who do not act on it (they
 * lack the permission of the action that clears it), so the dashboard shows each person only
 * their own queues.
 */
export const WorkQueues = Schema.Struct({
  /** Quotes waiting for the signed-in user's approval (`quotes.approve`). */
  quotesToApprove: Schema.NullOr(Schema.Int),
  /** Current specs whose latest version is pending or unapproved (`estimating.edit`). */
  specsToApprove: Schema.NullOr(Schema.Int),
  /** Open orders never acknowledged, or changed since (`orders.edit`). */
  ordersToAcknowledge: Schema.NullOr(Schema.Int),
  /** Outstanding jobs whose board is still to order (`purchasing.edit`). */
  jobsNeedingBoard: Schema.NullOr(Schema.Int),
  /** Open bought-in order lines with something still to order (`purchasing.edit`). */
  boughtInToOrder: Schema.NullOr(Schema.Int),
  /** Open PO lines due before `asOf` (`purchasing.edit`). */
  latePurchaseOrderLines: Schema.NullOr(Schema.Int),
  /** Outstanding jobs with board held for them and none issued yet (`production.book`). */
  boardToIssue: Schema.NullOr(Schema.Int),
  /** Finished jobs with nothing booked to stock (`production.book`). */
  jobsToBookToStock: Schema.NullOr(Schema.Int),
  /** Open order lines with something left to ship and stock to ship it (`despatch.edit`). */
  linesReadyToShip: Schema.NullOr(Schema.Int),
  /** Confirmed despatches without their signed proof of delivery (`despatch.edit`). */
  despatchesMissingProof: Schema.NullOr(Schema.Int),
});
export type WorkQueues = typeof WorkQueues.Type;

/**
 * Who sees each queue: the permission of the action that clears it (deciding a quote,
 * approving a spec, marking the acknowledgement sent, raising a PO, issuing board, booking to
 * stock, despatching, uploading the proof of delivery).
 */
export const QUEUE_PERMISSIONS = {
  quotesToApprove: "quotes.approve",
  specsToApprove: "estimating.edit",
  ordersToAcknowledge: "orders.edit",
  jobsNeedingBoard: "purchasing.edit",
  boughtInToOrder: "purchasing.edit",
  latePurchaseOrderLines: "purchasing.edit",
  boardToIssue: "production.book",
  jobsToBookToStock: "production.book",
  linesReadyToShip: "despatch.edit",
  despatchesMissingProof: "despatch.edit",
} as const satisfies { readonly [K in keyof WorkQueues]: Permission };

// ---------------------------------------------------------------------------
// A job's board

/**
 * Where a job's board is, from its POs, goods in and issues:
 *
 * - `not_needed`: its spec names no board (bought in, labour only), it is a kit job made from
 *   its components, or it came over from OrderlineBOX;
 * - `issued`: board has gone to the job;
 * - `received`: board is in and held for the job, none issued yet;
 * - `ordered` / `late`: on a PO not yet in, due on or after / before today;
 * - `from_stock`: cut from a stock sheet, none issued yet;
 * - `to_order`: none ordered, held or issued.
 */
export const JobBoardState = Schema.Literals([
  "not_needed",
  "to_order",
  "from_stock",
  "ordered",
  "late",
  "received",
  "issued",
]);
export type JobBoardState = typeof JobBoardState.Type;

export const JobBoardStatus = Schema.Struct({
  woNo: Schema.Int,
  state: JobBoardState,
  /** Earliest due date of the board still on order; null when none is. */
  dueOn: Schema.NullOr(IsoDate),
  /** Sheets on open PO lines for the job, not yet received. */
  onOrderQty: Schema.Number,
  /** Sheets on pallets held for the job. */
  heldQty: Schema.Number,
  /** Sheets issued to the job, net of returns. */
  issuedQty: Schema.Number,
});
export type JobBoardStatus = typeof JobBoardStatus.Type;

export const JobBoardStatusInput = Schema.Struct({
  asOf: IsoDate,
  /** One job (any status); omitted, every open or in-progress job. */
  woNo: Schema.optionalKey(PositiveInt),
});
export type JobBoardStatusInput = typeof JobBoardStatusInput.Type;

// ---------------------------------------------------------------------------
// Jobs Planning cannot see

/** An open or in-progress job with no operations, so it is on no machine's plan. */
export const JobWithoutRoute = Schema.Struct({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  dueOn: IsoDate,
});
export type JobWithoutRoute = typeof JobWithoutRoute.Type;

// ---------------------------------------------------------------------------
// Bought-in order lines to order

/** A supplier's price on file for the part, per its unit. */
export const BoughtInSupplierPrice = Schema.Struct({
  supplierCode: AccountCode,
  supplierName: Schema.String,
  /** Null for staff without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  unitCode: Schema.String,
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
});
export type BoughtInSupplierPrice = typeof BoughtInSupplierPrice.Type;

/** An open bought-in order line with something still to order from a supplier. */
export const BoughtInLineToOrder = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: Schema.Int,
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** `receive_to_stock`, or `supplier_despatch` (the supplier ships it; it is received first). */
  boughtInType: Schema.NullOr(Schema.String),
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** On PO lines for the order line that are not cancelled, received or not. */
  orderedQty: Schema.Number,
  /** What is left to order: the quantity less what is ordered or has shipped. */
  toOrderQty: Schema.Number,
  /** Stock of the part not held for any job, which may ship instead. */
  freeStock: Schema.Number,
  dueOn: IsoDate,
  /** The suppliers with a price on file for the part, cheapest first. */
  suppliers: Schema.Array(BoughtInSupplierPrice),
});
export type BoughtInLineToOrder = typeof BoughtInLineToOrder.Type;

export const ConfirmedBoughtInLine = Schema.Struct({
  salesOrderLineId: RowId,
  supplierCode: AccountCode,
  quantity: Positive,
  /** Per `unitCode`; defaults to the supplier's price on file. */
  price: Schema.optionalKey(NonNegative),
  /** Defaults to the unit of the supplier's price on file, else each. */
  unitCode: Schema.optionalKey(Schema.String),
  /** Defaults to the order line's due date. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type ConfirmedBoughtInLine = typeof ConfirmedBoughtInLine.Type;

// ---------------------------------------------------------------------------
// The group

export class QueueRpcs extends RpcGroup.make(
  /** The dashboard's queues: counts only, each null for staff who do not act on it. */
  Rpc.make("workQueues", {
    payload: WorkQueuesInput,
    success: WorkQueues,
  }),
  /** Where the board is for one job, or for every outstanding job. */
  Rpc.make("jobBoardStatus", {
    payload: JobBoardStatusInput,
    success: Schema.Array(JobBoardStatus),
  }),
  /** Outstanding jobs with no operations, due first. */
  Rpc.make("listJobsWithoutRoute", {
    payload: {},
    success: Schema.Array(JobWithoutRoute),
  }),
  /** Open bought-in order lines still to order, due first. */
  Rpc.make("listBoughtInLinesToOrder", {
    payload: {},
    success: Schema.Array(BoughtInLineToOrder),
  }),
  /**
   * Raises back-to-back POs for the bought-in order lines a buyer confirmed: one per supplier
   * and sales order, each line for its order line. Refuses a line with nothing left to order.
   */
  Rpc.make("raiseBoughtInPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedBoughtInLine).pipe(Schema.check(Schema.isMinLength(1))),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
