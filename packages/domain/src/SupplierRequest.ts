import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  PageRequest,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PurchaseOrderSendMethod } from "./Purchasing.ts";
import { PurchaseRefusals } from "./Surprising.ts";

/**
 * Supplier quote requests (OrderlineBOX `PCKt001dq`, printed by `PCKp023`): a supplier is asked to
 * price a kit list of one or more items (`PCKt001dk`), each at one or more quantities. RL One sends
 * no email: staff print the request or copy its text, record how it went, and enter the prices when
 * the reply comes back.
 */
export const SupplierRequestStatus = Schema.Literals(["draft", "sent", "replied", "cancelled"]);
export type SupplierRequestStatus = typeof SupplierRequestStatus.Type;

/**
 * `seq` is numbered across the whole request, so prices are entered by it; `itemSeq` is the item.
 */
export class SupplierRequestBreak extends Schema.Class<SupplierRequestBreak>(
  "SupplierRequestBreak",
)({
  seq: PositiveInt,
  itemSeq: PositiveInt,
  quantity: Schema.Number,
  unitCode: Schema.String,
  /** May not be what the quantity is counted in: sheets, per MSF. */
  priceUnitCode: Schema.String,
  /** Per `priceUnitCode`; `null` until replied, or without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

/** Inside size, board and print. */
export const SupplierRequestItemDetails = Schema.Struct({
  /** 0 where the item has none. */
  length16ths: Schema.Int,
  width16ths: Schema.Int,
  depth16ths: Schema.Int,
  grade: Schema.NullOr(Schema.String),
  fluteCode: Schema.NullOr(Schema.String),
  dieCut: Schema.Boolean,
  printed: Schema.Boolean,
  colours: Schema.Array(Schema.String),
});

/** Sixteenths of an inch. */
export const SupplierRequestBoard = Schema.Struct({
  materialId: RowId,
  grade: Schema.String,
  width16ths: PositiveInt,
  length16ths: PositiveInt,
});

export class SupplierRequestItem extends Schema.Class<SupplierRequestItem>("SupplierRequestItem")({
  seq: PositiveInt,
  /** `null` for one described in words only. */
  specNo: Schema.NullOr(ItemNo),
  customerCode: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** From the item's latest version; null with no item. */
  details: Schema.NullOr(SupplierRequestItemDetails),
  /** A PO can then be raised for it; null for anything but board sheets. */
  board: Schema.NullOr(SupplierRequestBoard),
}) {}

export class SupplierRequest extends Schema.Class<SupplierRequest>("SupplierRequest")({
  requestNo: PositiveInt,
  status: SupplierRequestStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** Its purchase-order email, for copying the request into. */
  supplierEmail: Schema.String,
  /** Of the supplier and its prices. */
  currencyCode: Schema.String,
  /**
   * The first one's number, shared by requests to several suppliers for the same things; null for a
   * request to one supplier only.
   */
  groupNo: Schema.NullOr(PositiveInt),
  orders: Schema.Array(PositiveInt),
  /** The first item's; `null` for one described in words only. */
  specNo: Schema.NullOr(ItemNo),
  customerCode: Schema.NullOr(Schema.String),
  /** That the prices are for, if any. */
  quoteNo: Schema.NullOr(PositiveInt),
  quoteReference: Schema.NullOr(Schema.String),
  description: Schema.String,
  notes: Schema.String,
  replyBy: Schema.NullOr(IsoDate),
  /** In order. */
  items: Schema.Array(SupplierRequestItem),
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
  quantity: Positive.check(atMost("quantity")),
  /** Default each (EAC). */
  unitCode: Schema.optionalKey(Code),
  /** Default `unitCode`, or MSF for board. */
  priceUnitCode: Schema.optionalKey(Code),
});
export type SupplierRequestBreakInput = typeof SupplierRequestBreakInput.Type;

const Breaks = Schema.Array(SupplierRequestBreakInput)
  .check(Schema.isMinLength(1))
  .check(Schema.isMaxLength(8));

/** An item number, a description, or both, or board sheets. */
export const SupplierRequestItemInput = Schema.Struct({
  /** Its description is the default description. */
  specNo: Schema.optionalKey(ItemNo),
  description: Schema.optionalKey(Schema.String),
  /** Not with an item number. The description defaults to the grade and size. */
  board: Schema.optionalKey(
    Schema.Struct({
      materialId: RowId,
      width16ths: PositiveInt.check(atMost("sixteenths")),
      length16ths: PositiveInt.check(atMost("sixteenths")),
    }),
  ),
  breaks: Breaks,
});
export type SupplierRequestItemInput = typeof SupplierRequestItemInput.Type;

/** On one request. */
export const MAX_SUPPLIER_REQUEST_ITEMS = 20;

const Items = Schema.Array(SupplierRequestItemInput)
  .check(Schema.isMinLength(1))
  .check(Schema.isMaxLength(MAX_SUPPLIER_REQUEST_ITEMS));

/** Asked for the same prices at once. */
export const MAX_REQUEST_SUPPLIERS = 8;

const OtherSuppliers = Schema.Array(AccountCode)
  .check(Schema.isMinLength(1))
  .check(Schema.isMaxLength(MAX_REQUEST_SUPPLIERS - 1));

/** What a price becomes on a purchase order; `sundry` = words. */
export const RequestOrderType = Schema.Literals(["board", "stocked_product", "sundry"]);
export type RequestOrderType = typeof RequestOrderType.Type;

/** The purchase order line a price would make, and the prices kept on file it would change. */
export class SupplierRequestChoice extends Schema.Class<SupplierRequestChoice>(
  "SupplierRequestChoice",
)({
  /** `SupplierRequestBreak.seq`. */
  seq: PositiveInt,
  itemSeq: PositiveInt,
  orderType: RequestOrderType,
  /** Why it can't go on a purchase order; null when it can. */
  orderProblem: Schema.NullOr(Schema.String),
  /** Of the order line; board per MSF. */
  quantity: Schema.Number,
  unitCode: Schema.String,
  price: Schema.NullOr(Schema.Number),
  /** In the supplier's currency. */
  value: Schema.NullOr(Schema.Number),
  /**
   * What purchasing orders at, and what estimators quote from, now and with this one kept, each per
   * `unitCode` in the supplier's currency. Null for something described in words only.
   */
  kept: Schema.NullOr(
    Schema.Struct({
      unitCode: Schema.String,
      /** "orders from 5,000 to 20,000 ft²"; "" for every order. */
      orders: Schema.String,
      buyingNow: Schema.NullOr(Schema.Number),
      buyingThen: Schema.NullOr(Schema.Number),
      quotingNow: Schema.NullOr(Schema.Number),
      quotingThen: Schema.NullOr(Schema.Number),
      /** What the price list doesn't take, and why. */
      note: Schema.String,
    }),
  ),
}) {}

export class SupplierRequestOrder extends Schema.Class<SupplierRequestOrder>(
  "SupplierRequestOrder",
)({
  poNo: PositiveInt,
  /** As the supplier's price. */
  pricesKept: Schema.Int,
}) {}

const listSupplierRequestsFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  specNo: Schema.optionalKey(ItemNo),
  /** Only those asked for this quote. */
  quoteNo: Schema.optionalKey(PositiveInt),
  /** `SupplierRequest.groupNo`. */
  groupNo: Schema.optionalKey(PositiveInt),
  status: Schema.optionalKey(SupplierRequestStatus),
  includeClosed: Schema.optionalKey(Schema.Boolean),
};

export class SupplierRequestRpcs extends RpcGroup.make(
  /** Open (draft and sent) only unless `includeClosed`. */
  Rpc.make("listSupplierRequests", {
    payload: listSupplierRequestsFilters,
    success: Schema.Array(SupplierRequest),
  }),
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
   * One item (`specNo`, `description` and `breaks`) or several (`items`), not both. Each of
   * `otherSuppliers` gets a request of its own, and their answers are compared side by side; the
   * first supplier's is returned.
   */
  Rpc.make("createSupplierRequest", {
    payload: {
      supplierCode: AccountCode,
      otherSuppliers: Schema.optionalKey(OtherSuppliers),
      specNo: Schema.optionalKey(ItemNo),
      description: Schema.optionalKey(Schema.String),
      notes: Schema.optionalKey(Schema.String),
      replyBy: Schema.optionalKey(IsoDate),
      quoteNo: Schema.optionalKey(PositiveInt),
      breaks: Schema.optionalKey(Breaks),
      items: Schema.optionalKey(Items),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /**
   * Draft only. `description` and `breaks` change a one-item request's item and are refused on a
   * longer list. `otherDrafts` makes the same change to the other suppliers' requests still in
   * draft.
   */
  Rpc.make("updateSupplierRequest", {
    payload: {
      requestNo: PositiveInt,
      description: Schema.optionalKey(Schema.NonEmptyString),
      notes: Schema.optionalKey(Schema.String),
      replyBy: Schema.optionalKey(Schema.NullOr(IsoDate)),
      breaks: Schema.optionalKey(Breaks),
      items: Schema.optionalKey(Items),
      otherDrafts: Schema.optionalKey(Schema.Boolean),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /**
   * A new draft for each, compared with this one. A supplier already asked (and not cancelled) is
   * refused.
   */
  Rpc.make("askOtherSuppliers", {
    payload: { requestNo: PositiveInt, supplierCodes: OtherSuppliers },
    success: Schema.Array(SupplierRequest),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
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
   * A quantity left out was not quoted. Entering it again corrects it. The handler needs
   * `costs.view`.
   */
  Rpc.make("recordSupplierRequestReply", {
    payload: {
      requestNo: PositiveInt,
      repliedOn: Schema.optionalKey(IsoDate),
      prices: Schema.Array(
        Schema.Struct({ seq: PositiveInt, price: NonNegative.check(atMost("price")) }),
      ),
      note: Schema.optionalKey(Schema.String),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** See `SupplierRequestChoice`. */
  Rpc.make("supplierRequestChoices", {
    payload: { requestNo: PositiveInt },
    success: Schema.Array(SupplierRequestChoice),
    error: Schema.Union([NotFound, Forbidden]),
  }),
  /**
   * What purchase orders start from, and for board what estimators quote from. One price an item,
   * by `seq`.
   */
  Rpc.make("keepSupplierRequestPrices", {
    payload: { requestNo: PositiveInt, seqs: Schema.Array(PositiveInt) },
    success: Schema.Array(SupplierRequestChoice),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, Forbidden]),
  }),
  /**
   * One price an item, by `seq`, all the same kind of thing (`SupplierRequestChoice.orderType`).
   * With `keepPrices` they are kept too, as `keepSupplierRequestPrices` does.
   */
  Rpc.make("raiseSupplierRequestOrder", {
    payload: {
      requestNo: PositiveInt,
      lines: Schema.Array(
        Schema.Struct({
          seq: PositiveInt,
          /** Other than the one priced, counted as it was. */
          quantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
        }),
      ),
      dueOn: Schema.optionalKey(IsoDate),
      keepPrices: Schema.optionalKey(Schema.Boolean),
    },
    success: SupplierRequestOrder,
    error: Schema.Union([...PurchaseRefusals, Forbidden]),
  }),
  Rpc.make("cancelSupplierRequest", {
    payload: { requestNo: PositiveInt },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
