import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  Code,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Positive,
  PositiveInt,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PurchaseOrderSendMethod } from "./Purchasing.ts";

/**
 * Supplier quote requests (OrderlineBOX `PCKt001dq` on a spec's pricing, printed by Supplier
 * Requests `PCKp023`): a buyer asks a supplier to price an item, or anything described, at one
 * or more quantities. RL One sends no email: staff print the request or copy its text, and
 * record how it went, as they do for quotes and purchase orders. The supplier's price for each
 * quantity is entered when the reply comes back.
 *
 * - `draft`: not sent yet; everything can still change.
 * - `sent`: recorded as sent, waiting on the reply.
 * - `replied`: the reply is in.
 * - `cancelled`: no longer wanted.
 */
export const SupplierRequestStatus = Schema.Literals(["draft", "sent", "replied", "cancelled"]);
export type SupplierRequestStatus = typeof SupplierRequestStatus.Type;

/** One quantity the supplier is asked to price, with its price once the reply is in. */
export class SupplierRequestBreak extends Schema.Class<SupplierRequestBreak>(
  "SupplierRequestBreak",
)({
  seq: PositiveInt,
  quantity: Schema.Number,
  unitCode: Schema.String,
  /** The supplier's price per `unitCode`; `null` until replied, or without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

export class SupplierRequest extends Schema.Class<SupplierRequest>("SupplierRequest")({
  requestNo: PositiveInt,
  status: SupplierRequestStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's purchase-order email, for copying the request into an email. */
  supplierEmail: Schema.String,
  /** The item the request is for; `null` for one described in words only. */
  specNo: Schema.NullOr(ItemNo),
  customerCode: Schema.NullOr(Schema.String),
  description: Schema.String,
  notes: Schema.String,
  replyBy: Schema.NullOr(IsoDate),
  breaks: Schema.Array(SupplierRequestBreak),
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  sentAt: Schema.NullOr(Schema.Date),
  sentByName: Schema.NullOr(Schema.String),
  sentMethod: Schema.NullOr(PurchaseOrderSendMethod),
  sentTo: Schema.String,
  repliedOn: Schema.NullOr(IsoDate),
  replyNote: Schema.String,
  cancelledAt: Schema.NullOr(Schema.Date),
}) {}

export const SupplierRequestBreakInput = Schema.Struct({
  quantity: Positive,
  /** Default each (EAC). */
  unitCode: Schema.optionalKey(Code),
});
export type SupplierRequestBreakInput = typeof SupplierRequestBreakInput.Type;

const Breaks = Schema.Array(SupplierRequestBreakInput).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(8)),
);

export class SupplierRequestRpcs extends RpcGroup.make(
  /** Newest first; open (draft and sent) only unless `includeClosed`. */
  Rpc.make("listSupplierRequests", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      specNo: Schema.optionalKey(ItemNo),
      status: Schema.optionalKey(SupplierRequestStatus),
      includeClosed: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(SupplierRequest),
  }),
  Rpc.make("getSupplierRequest", {
    payload: { requestNo: PositiveInt },
    success: SupplierRequest,
    error: NotFound,
  }),
  Rpc.make("createSupplierRequest", {
    payload: {
      supplierCode: AccountCode,
      /** The item to price; its description is the default description. */
      specNo: Schema.optionalKey(ItemNo),
      description: Schema.optionalKey(Schema.String),
      notes: Schema.optionalKey(Schema.String),
      replyBy: Schema.optionalKey(IsoDate),
      breaks: Breaks,
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /** Changes a request still in draft. */
  Rpc.make("updateSupplierRequest", {
    payload: {
      requestNo: PositiveInt,
      description: Schema.optionalKey(Schema.NonEmptyString),
      notes: Schema.optionalKey(Schema.String),
      replyBy: Schema.optionalKey(Schema.NullOr(IsoDate)),
      breaks: Schema.optionalKey(Breaks),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /** Records how the request went to the supplier. Sending again replaces the record. */
  Rpc.make("recordSupplierRequestSent", {
    payload: {
      requestNo: PositiveInt,
      method: PurchaseOrderSendMethod,
      sentTo: Schema.optionalKey(Schema.String),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Enters the supplier's reply: a price for each quantity priced (by `seq`; a quantity left
   * out was not quoted). Entering it again corrects it. The handler needs `costs.view`.
   */
  Rpc.make("recordSupplierRequestReply", {
    payload: {
      requestNo: PositiveInt,
      repliedOn: Schema.optionalKey(IsoDate),
      prices: Schema.Array(Schema.Struct({ seq: PositiveInt, price: NonNegative })),
      note: Schema.optionalKey(Schema.String),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("cancelSupplierRequest", {
    payload: { requestNo: PositiveInt },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
