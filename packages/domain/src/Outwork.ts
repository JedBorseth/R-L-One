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
 * Work a supplier does for us (go-live questionnaire P9; docs/departures.md, "Outwork").
 *
 * - One step of a job. The step names an outside process, and a sundry PO (50xxx) of category
 *   `out_work` is raised whose line points at the job and step.
 * - A whole item: the order line is bought finished on a back-to-back PO (40xxx) and received
 *   into stock for it.
 *
 * What goes out is recorded against the PO line (`recordOutworkSend`). What comes back is an
 * ordinary goods receipt (`receiveGoods`): it books the step, completes it when the line is
 * complete, and puts the PO's price on the job.
 */

export const OutworkKind = Schema.Literals(["step", "whole_item"]);

/**
 * `to_order`: no purchase order is open. `ordered`: nothing recorded as sent. `back`: the PO line
 * is complete.
 */
export const OutworkStatus = Schema.Literals(["to_order", "ordered", "out", "part_back", "back"]);
export type OutworkStatus = typeof OutworkStatus.Type;

/** Append-only: a negative quantity corrects an earlier one. */
export class OutworkSend extends Schema.Class<OutworkSend>("OutworkSend")({
  id: RowId,
  poLineId: RowId,
  quantity: Schema.Number,
  sentOn: IsoDate,
  notes: Schema.String,
  createdAt: Schema.Date,
}) {}

export const QuotedOutwork = Schema.Struct({
  /** As the quote named it: "Litho print, 4 colours". */
  label: Schema.String,
  /** As typed on the quote; empty when it did not say. */
  supplier: Schema.String,
  currencyCode: Schema.String,
  /** What `price` is for. */
  per: Schema.Literals(["piece", "order"]),
  /** At the step's quantity. Null without `costs.view`, or when the quote had no cost for it. */
  price: Schema.NullOr(Schema.Number),
  /** For the order; null for none, or without `costs.view`. */
  shipping: Schema.NullOr(Schema.Number),
});
export type QuotedOutwork = typeof QuotedOutwork.Type;

/** The step's fields are null for a whole item, the PO line's while `to_order`. */
export class OutworkItem extends Schema.Class<OutworkItem>("OutworkItem")({
  kind: OutworkKind,
  status: OutworkStatus,
  /** Null for a whole item with no job. */
  woNo: Schema.NullOr(Schema.Int),
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  jobDueOn: IsoDate,
  operationId: Schema.NullOr(RowId),
  seq: Schema.NullOr(Schema.Int),
  processCode: Schema.NullOr(Schema.String),
  process: Schema.NullOr(Schema.String),
  /** Still to come back. */
  stepRemainingQty: Schema.NullOr(Schema.Number),
  poLineId: Schema.NullOr(RowId),
  poNo: Schema.NullOr(Schema.Int),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** In the PO line's unit. 0 while `to_order`. */
  quantity: Schema.Number,
  unitCode: Schema.NullOr(Schema.String),
  sentQty: Schema.Number,
  receivedQty: Schema.Number,
  /** From the supplier. */
  dueBackOn: Schema.NullOr(IsoDate),
  sends: Schema.Array(OutworkSend),
  /** Null for a whole item, or a step no quote priced. */
  quoted: Schema.NullOr(QuotedOutwork),
}) {}

export const ListOutworkInput = Schema.Struct({
  woNo: Schema.optionalKey(PositiveInt),
  orderNo: Schema.optionalKey(PositiveInt),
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
   * Call the work off against this blanket PO (OrderlineBOX `WIPm007`): a new line on it instead of
   * a PO of its own. Must be an open sundry PO of category `out_work` from the same supplier; a
   * printed one takes the line without unlocking.
   */
  blanketPoNo: Schema.optionalKey(PositiveInt),
  /**
   * `quantity` counts sheets of the job, not pieces: the work comes before they are cut. The
   * default description says so.
   */
  inSheets: Schema.optionalKey(Schema.Boolean),
  /**
   * `quantity` counts pieces, which go out as this many sheets: the default description says both.
   */
  onSheets: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  /** A charge of its own on the PO. */
  shipping: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  ...OrderFields,
});
export type RaiseOutworkOrderInput = typeof RaiseOutworkOrderInput.Type;

export const RaiseLineOrderInput = Schema.Struct({
  salesOrderLineId: RowId,
  /** Default: the order line's. */
  description: Schema.optionalKey(Schema.String),
  /** Their own part reference. */
  supplierRef: Schema.optionalKey(Schema.String),
  ...OrderFields,
});
export type RaiseLineOrderInput = typeof RaiseLineOrderInput.Type;

export const RecordOutworkSendInput = Schema.Struct({
  poLineId: RowId,
  /** Pieces. Negative corrects an earlier send-out; the total never drops below 0. */
  quantity: Schema.Number.check(within("quantity")),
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
  /** To order first, then by the day due back. */
  Rpc.make("listOutwork", {
    payload: ListOutworkInput,
    success: Schema.Array(OutworkItem),
  }),
  /** The step comes off the plan. Refused while it has an open PO or in-house bookings. */
  Rpc.make("raiseOutworkOrder", {
    payload: RaiseOutworkOrderInput,
    success: PurchaseOrder,
    error: RaiseErrors,
  }),
  /**
   * The line's job, if it has one, comes off the plan and completes when the goods are in; refused
   * once it has started or has board on order.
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
