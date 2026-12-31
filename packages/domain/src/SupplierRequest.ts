import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  Code,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  PageRequest,
  Positive,
  PositiveInt,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PurchaseOrderSendMethod } from "./Purchasing.ts";

/**
 * Supplier quote requests (OrderlineBOX `PCKt001dq` on a spec's pricing, printed by Supplier
 * Requests `PCKp023`): a buyer asks a supplier to price a kit list of one or more items
 * (`PCKt001dk`), each an item number or anything described, each at one or more quantities. RL One sends no email: staff print the request or copy its text, and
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

/**
 * One quantity the supplier is asked to price, with its price once the reply is in. `seq` is
 * numbered across the whole request, so prices are entered by it; `itemSeq` is the item.
 */
export class SupplierRequestBreak extends Schema.Class<SupplierRequestBreak>(
  "SupplierRequestBreak",
)({
  seq: PositiveInt,
  itemSeq: PositiveInt,
  quantity: Schema.Number,
  unitCode: Schema.String,
  /** The supplier's price per `unitCode`; `null` until replied, or without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

/** The item as made: its inside size, board and print. */
export const SupplierRequestItemDetails = Schema.Struct({
  /** Length, width and depth; 0 where the item has none. */
  length16ths: Schema.Int,
  width16ths: Schema.Int,
  depth16ths: Schema.Int,
  /** The board grade; null when none is on the item. */
  grade: Schema.NullOr(Schema.String),
  fluteCode: Schema.NullOr(Schema.String),
  dieCut: Schema.Boolean,
  printed: Schema.Boolean,
  colours: Schema.Array(Schema.String),
});
export type SupplierRequestItemDetails = typeof SupplierRequestItemDetails.Type;

/** One line of a request's kit list: what the supplier is to price. */
export class SupplierRequestItem extends Schema.Class<SupplierRequestItem>("SupplierRequestItem")({
  seq: PositiveInt,
  /** The item; `null` for one described in words only. */
  specNo: Schema.NullOr(ItemNo),
  customerCode: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** What the item's latest version says of it, for the supplier to price; null with no item. */
  details: Schema.NullOr(SupplierRequestItemDetails),
}) {}

export class SupplierRequest extends Schema.Class<SupplierRequest>("SupplierRequest")({
  requestNo: PositiveInt,
  status: SupplierRequestStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's purchase-order email, for copying the request into an email. */
  supplierEmail: Schema.String,
  /** The first item's number; `null` for one described in words only. */
  specNo: Schema.NullOr(ItemNo),
  customerCode: Schema.NullOr(Schema.String),
  /** The quote the prices are for, if any, and its reference. */
  quoteNo: Schema.NullOr(PositiveInt),
  quoteReference: Schema.NullOr(Schema.String),
  /** The first item's description. */
  description: Schema.String,
  notes: Schema.String,
  replyBy: Schema.NullOr(IsoDate),
  /** The kit list, in order: one item for most requests. */
  items: Schema.Array(SupplierRequestItem),
  /** Every item's quantities, item by item. */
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

/** One item to price: an item number, a description, or both, and up to eight quantities. */
export const SupplierRequestItemInput = Schema.Struct({
  /** The item to price; its description is the default description. */
  specNo: Schema.optionalKey(ItemNo),
  description: Schema.optionalKey(Schema.String),
  breaks: Breaks,
});
export type SupplierRequestItemInput = typeof SupplierRequestItemInput.Type;

/** The most items one request asks for. */
export const MAX_SUPPLIER_REQUEST_ITEMS = 20;

const Items = Schema.Array(SupplierRequestItemInput).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(MAX_SUPPLIER_REQUEST_ITEMS)),
);

/** What `listSupplierRequests` and `pageSupplierRequests` filter by. */
const listSupplierRequestsFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  specNo: Schema.optionalKey(ItemNo),
  /** Only those asked for this quote. */
  quoteNo: Schema.optionalKey(PositiveInt),
  status: Schema.optionalKey(SupplierRequestStatus),
  includeClosed: Schema.optionalKey(Schema.Boolean),
};

export class SupplierRequestRpcs extends RpcGroup.make(
  /** Newest first; open (draft and sent) only unless `includeClosed`. */
  Rpc.make("listSupplierRequests", {
    payload: listSupplierRequestsFilters,
    success: Schema.Array(SupplierRequest),
  }),
  /** `listSupplierRequests` a page at a time, with no cap. */
  Rpc.make("pageSupplierRequests", {
    payload: { ...listSupplierRequestsFilters, ...PageRequest },
    success: ListPage(SupplierRequest),
  }),
  Rpc.make("getSupplierRequest", {
    payload: { requestNo: PositiveInt },
    success: SupplierRequest,
    error: NotFound,
  }),
  /**
   * Asks for one item (`specNo`, `description` and `breaks`) or a kit list of several
   * (`items`); give one or the other.
   */
  Rpc.make("createSupplierRequest", {
    payload: {
      supplierCode: AccountCode,
      /** The item to price; its description is the default description. */
      specNo: Schema.optionalKey(ItemNo),
      description: Schema.optionalKey(Schema.String),
      notes: Schema.optionalKey(Schema.String),
      replyBy: Schema.optionalKey(IsoDate),
      /** The quote the prices are for. */
      quoteNo: Schema.optionalKey(PositiveInt),
      breaks: Schema.optionalKey(Breaks),
      items: Schema.optionalKey(Items),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /**
   * Changes a request still in draft. `items` replaces the kit list; `description` and
   * `breaks` change a one-item request's item and are refused on a longer list.
   */
  Rpc.make("updateSupplierRequest", {
    payload: {
      requestNo: PositiveInt,
      description: Schema.optionalKey(Schema.NonEmptyString),
      notes: Schema.optionalKey(Schema.String),
      replyBy: Schema.optionalKey(Schema.NullOr(IsoDate)),
      breaks: Schema.optionalKey(Breaks),
      items: Schema.optionalKey(Items),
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
