import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { PurchaseOrder } from "./Purchasing.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Outwork: work a supplier does for us (go-live questionnaire P9).
 *
 * - One step of a job, such as printing the sheets. The step names an outside process, and a
 *   subcontract purchase order is raised for it from the job: a sundry PO (50xxx) of category
 *   `out_work` whose line points at the job and step.
 * - A whole item. The order line is bought finished from a supplier on a back-to-back PO
 *   (40xxx) that points at the order line, and is received into stock for it.
 *
 * What goes out is recorded against the PO line (`recordOutworkSend`). What comes back is an
 * ordinary goods receipt (`receiveGoods`): it books the step, completes it when the line is
 * complete, and puts the PO's price on the job. See docs/departures.md ("Outwork").
 */

export const OutworkKind = Schema.Literals(["step", "whole_item"]);
export type OutworkKind = typeof OutworkKind.Type;

/**
 * - `to_order`: a supplier does the step and no purchase order is open for it.
 * - `ordered`: on order, with nothing recorded as sent.
 * - `out`: sent to the supplier, nothing back yet.
 * - `part_back`: some of it is back.
 * - `back`: the PO line is complete.
 */
export const OutworkStatus = Schema.Literals(["to_order", "ordered", "out", "part_back", "back"]);
export type OutworkStatus = typeof OutworkStatus.Type;

/** One send-out to the supplier. Append-only: a negative quantity corrects an earlier one. */
export class OutworkSend extends Schema.Class<OutworkSend>("OutworkSend")({
  id: RowId,
  poLineId: RowId,
  quantity: Schema.Number,
  sentOn: IsoDate,
  notes: Schema.String,
  createdAt: Schema.Date,
}) {}

/** What the quote a job came from priced a step's outside work at. */
export const QuotedOutwork = Schema.Struct({
  /** What it is, as the quote named it: "Litho print, 4 colours". */
  label: Schema.String,
  /** Who it was priced with, as typed on the quote; empty when it did not say. */
  supplier: Schema.String,
  currencyCode: Schema.String,
  /** What `price` is for: each piece, or the whole order. */
  per: Schema.Literals(["piece", "order"]),
  /** At the step's quantity. Null without `costs.view`, or when the quote had no cost for it. */
  price: Schema.NullOr(Schema.Number),
  /** Shipping it in, for the order; null for none, or without `costs.view`. */
  shipping: Schema.NullOr(Schema.Number),
});
export type QuotedOutwork = typeof QuotedOutwork.Type;

/** A job step or order line a supplier is doing, with its purchase order line if it has one. */
export class OutworkItem extends Schema.Class<OutworkItem>("OutworkItem")({
  kind: OutworkKind,
  status: OutworkStatus,
  /** Null for a whole item on an order line with no job. */
  woNo: Schema.NullOr(Schema.Int),
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  /** The job or order line in words. */
  description: Schema.String,
  /** When the job, or the order line, is due. */
  jobDueOn: IsoDate,
  /** The step. Null for a whole item. */
  operationId: Schema.NullOr(RowId),
  seq: Schema.NullOr(Schema.Int),
  processCode: Schema.NullOr(Schema.String),
  process: Schema.NullOr(Schema.String),
  /** The step's quantity still to come back. Null for a whole item. */
  stepRemainingQty: Schema.NullOr(Schema.Number),
  /** The purchase order line. Null while `to_order`. */
  poLineId: Schema.NullOr(RowId),
  poNo: Schema.NullOr(Schema.Int),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Ordered, sent and received, in the PO line's unit. 0 while `to_order`. */
  quantity: Schema.Number,
  unitCode: Schema.NullOr(Schema.String),
  sentQty: Schema.Number,
  receivedQty: Schema.Number,
  /** When the supplier is due to have it back. */
  dueBackOn: Schema.NullOr(IsoDate),
  /** Every send-out, oldest first. */
  sends: Schema.Array(OutworkSend),
  /** What the quote priced the step at; null for a step no quote priced, and for a whole item. */
  quoted: Schema.NullOr(QuotedOutwork),
}) {}

export const ListOutworkInput = Schema.Struct({
  /** One job's outwork. */
  woNo: Schema.optionalKey(PositiveInt),
  /** The outwork of a sales order's lines and their jobs. */
  orderNo: Schema.optionalKey(PositiveInt),
  /** Leave out what is back. */
  openOnly: Schema.optionalKey(Schema.Boolean),
});
export type ListOutworkInput = typeof ListOutworkInput.Type;

const OrderFields = {
  supplierCode: AccountCode,
  /** In `unitCode`: pieces, or 1 for a LOT price. */
  quantity: Positive.check(atMost("quantity")),
  /** Default each (EAC). */
  unitCode: Schema.optionalKey(Code),
  price: NonNegative.check(atMost("price")),
  /** When it is due back. */
  dueOn: IsoDate,
  notes: Schema.optionalKey(Schema.String),
};

export const RaiseOutworkOrderInput = Schema.Struct({
  operationId: RowId,
  /** Sends an in-house step out first; required unless the step already names a process. */
  outsideProcessCode: Schema.optionalKey(Code),
  /** Default: the process, part and description. */
  description: Schema.optionalKey(Schema.String),
  /**
   * Call the work off against this open outwork PO of the supplier (the blanket PO of its
   * contract for the process, OrderlineBOX `WIPm007`): the step becomes a new line on it
   * instead of a PO of its own. Must be an open sundry PO of category `out_work` from the
   * same supplier; a printed one takes the line without unlocking.
   */
  blanketPoNo: Schema.optionalKey(PositiveInt),
  /**
   * `quantity` counts sheets of the job, not pieces: the work comes before they are cut. The
   * line then says so by default, with the sheet's size, how many come out of it and its board.
   */
  inSheets: Schema.optionalKey(Schema.Boolean),
  /**
   * `quantity` counts pieces, and the supplier gets them as this many sheets: the default
   * description says both.
   */
  onSheets: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  /** What the supplier ships it for, put on the PO as a charge of its own. */
  shipping: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  ...OrderFields,
});
export type RaiseOutworkOrderInput = typeof RaiseOutworkOrderInput.Type;

export const RaiseLineOrderInput = Schema.Struct({
  salesOrderLineId: RowId,
  /** Default: the order line's. */
  description: Schema.optionalKey(Schema.String),
  /** The supplier's own part reference for the item. */
  supplierRef: Schema.optionalKey(Schema.String),
  ...OrderFields,
});
export type RaiseLineOrderInput = typeof RaiseLineOrderInput.Type;

export const RecordOutworkSendInput = Schema.Struct({
  poLineId: RowId,
  /** Pieces sent. Negative corrects an earlier send-out; the total never drops below 0. */
  quantity: Schema.Number.check(within("quantity")),
  /** Default today. */
  sentOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
  /** A retried request with the same key returns the first send-out. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type RecordOutworkSendInput = typeof RecordOutworkSendInput.Type;

const RaiseErrors = Schema.Union([
  NeedsConfirming,
  NotFound,
  UnknownReference,
  InvalidState,
  ValidationFailed,
]);

export class OutworkRpcs extends RpcGroup.make(
  /** Steps and whole items with suppliers: to order first, then by the day due back. */
  Rpc.make("listOutwork", {
    payload: ListOutworkInput,
    success: Schema.Array(OutworkItem),
  }),
  /**
   * Raises the subcontract PO for a job step: a sundry PO (50xxx), category `out_work`, or a
   * new line on the blanket PO given (`blanketPoNo`). The step comes off the plan. Refused while the step has an open PO or in-house bookings.
   */
  Rpc.make("raiseOutworkOrder", {
    payload: RaiseOutworkOrderInput,
    success: PurchaseOrder,
    error: RaiseErrors,
  }),
  /**
   * Buys an order line's whole item from a supplier on a back-to-back PO (40xxx). Its job, if
   * it has one, comes off the plan and completes when the goods are in; refused once the job
   * has started or has board on order.
   */
  Rpc.make("raiseLineOrder", {
    payload: RaiseLineOrderInput,
    success: PurchaseOrder,
    error: RaiseErrors,
  }),
  Rpc.make("recordOutworkSend", {
    payload: RecordOutworkSendInput,
    success: OutworkSend,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
