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
import { NeedsConfirming } from "./Surprising.ts";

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
  /** What the price is per, which may not be what the quantity is counted in: sheets, per MSF. */
  priceUnitCode: Schema.String,
  /** The supplier's price per `priceUnitCode`; `null` until replied, or without `costs.view`. */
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

/** Board to be priced: its grade and the sheet, sixteenths of an inch. */
export const SupplierRequestBoard = Schema.Struct({
  materialId: RowId,
  grade: Schema.String,
  width16ths: PositiveInt,
  length16ths: PositiveInt,
});
export type SupplierRequestBoard = typeof SupplierRequestBoard.Type;

/** One line of a request's kit list: what the supplier is to price. */
export class SupplierRequestItem extends Schema.Class<SupplierRequestItem>("SupplierRequestItem")({
  seq: PositiveInt,
  /** The item; `null` for one described in words only. */
  specNo: Schema.NullOr(ItemNo),
  customerCode: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** What the item's latest version says of it, for the supplier to price; null with no item. */
  details: Schema.NullOr(SupplierRequestItemDetails),
  /** Board sheets, which a PO can then be raised for; null for anything else. */
  board: Schema.NullOr(SupplierRequestBoard),
}) {}

export class SupplierRequest extends Schema.Class<SupplierRequest>("SupplierRequest")({
  requestNo: PositiveInt,
  status: SupplierRequestStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's purchase-order email, for copying the request into an email. */
  supplierEmail: Schema.String,
  /** The supplier's currency, which its prices are in. */
  currencyCode: Schema.String,
  /**
   * Requests to several suppliers for the same things share the first one's number; null for a
   * request to one supplier only.
   */
  groupNo: Schema.NullOr(PositiveInt),
  /** The purchase orders raised from its prices. */
  orders: Schema.Array(PositiveInt),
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
  quantity: Positive.check(atMost("quantity")),
  /** Default each (EAC). */
  unitCode: Schema.optionalKey(Code),
  /** Default `unitCode`, or MSF for board. */
  priceUnitCode: Schema.optionalKey(Code),
});
export type SupplierRequestBreakInput = typeof SupplierRequestBreakInput.Type;

const Breaks = Schema.Array(SupplierRequestBreakInput).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(8)),
);

/**
 * One item to price: an item number, a description, or both, or board sheets of a grade and
 * size, and up to eight quantities.
 */
export const SupplierRequestItemInput = Schema.Struct({
  /** The item to price; its description is the default description. */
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

/** The most items one request asks for. */
export const MAX_SUPPLIER_REQUEST_ITEMS = 20;

const Items = Schema.Array(SupplierRequestItemInput).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(MAX_SUPPLIER_REQUEST_ITEMS)),
);

/** The most suppliers asked for the same prices at once. */
export const MAX_REQUEST_SUPPLIERS = 8;

const OtherSuppliers = Schema.Array(AccountCode).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(MAX_REQUEST_SUPPLIERS - 1)),
);

/** What a price on a reply becomes, on a purchase order: board, a bought-in product, or words. */
export const RequestOrderType = Schema.Literals(["board", "stocked_product", "sundry"]);
export type RequestOrderType = typeof RequestOrderType.Type;

/**
 * What one price on a supplier's reply would do (`supplierRequestChoices`): the purchase order
 * line it makes, and the prices kept on file it would change.
 */
export class SupplierRequestChoice extends Schema.Class<SupplierRequestChoice>(
  "SupplierRequestChoice",
)({
  /** The quantity (`SupplierRequestBreak.seq`) the price is for. */
  seq: PositiveInt,
  itemSeq: PositiveInt,
  orderType: RequestOrderType,
  /** Why it can't go on a purchase order; null when it can. */
  orderProblem: Schema.NullOr(Schema.String),
  /** The order line: its quantity, unit and price, board per MSF. */
  quantity: Schema.Number,
  unitCode: Schema.String,
  price: Schema.NullOr(Schema.Number),
  /** What the line comes to, in the supplier's currency. */
  value: Schema.NullOr(Schema.Number),
  /**
   * The supplier's price purchasing orders at, and the price estimators quote from, now and with
   * this one kept, each per `keptUnitCode` in the supplier's currency. Null when no price is kept
   * for it: something described in words only.
   */
  kept: Schema.NullOr(
    Schema.Struct({
      unitCode: Schema.String,
      /** Which orders the price is for: "orders from 5,000 to 20,000 ft²"; "" for every order. */
      orders: Schema.String,
      buyingNow: Schema.NullOr(Schema.Number),
      buyingThen: Schema.NullOr(Schema.Number),
      quotingNow: Schema.NullOr(Schema.Number),
      quotingThen: Schema.NullOr(Schema.Number),
      /** What the price list doesn't take, and why; "" for nothing to say. */
      note: Schema.String,
    }),
  ),
}) {}

/** The purchase order raised from a request's prices. */
export class SupplierRequestOrder extends Schema.Class<SupplierRequestOrder>(
  "SupplierRequestOrder",
)({
  poNo: PositiveInt,
  /** How many of its prices were kept as the supplier's price. */
  pricesKept: Schema.Int,
}) {}

/** What `listSupplierRequests` and `pageSupplierRequests` filter by. */
const listSupplierRequestsFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  specNo: Schema.optionalKey(ItemNo),
  /** Only those asked for this quote. */
  quoteNo: Schema.optionalKey(PositiveInt),
  /** The requests that went to several suppliers together, by the first one's number. */
  groupNo: Schema.optionalKey(PositiveInt),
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
   * (`items`); give one or the other. With `otherSuppliers`, each of them gets a request of its
   * own for the same things, and their answers are compared side by side; the first supplier's
   * request is returned.
   */
  Rpc.make("createSupplierRequest", {
    payload: {
      supplierCode: AccountCode,
      otherSuppliers: Schema.optionalKey(OtherSuppliers),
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
   * `otherDrafts` makes the same change to the other suppliers' requests still in draft.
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
   * Asks more suppliers for the same things: a new draft for each, compared with this one. A
   * supplier already asked (and not cancelled) is refused.
   */
  Rpc.make("askOtherSuppliers", {
    payload: { requestNo: PositiveInt, supplierCodes: OtherSuppliers },
    success: Schema.Array(SupplierRequest),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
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
      prices: Schema.Array(
        Schema.Struct({ seq: PositiveInt, price: NonNegative.check(atMost("price")) }),
      ),
      note: Schema.optionalKey(Schema.String),
    },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** What each price on a reply would order, and the kept prices it would change. */
  Rpc.make("supplierRequestChoices", {
    payload: { requestNo: PositiveInt },
    success: Schema.Array(SupplierRequestChoice),
    error: Schema.Union([NotFound, Forbidden]),
  }),
  /**
   * Keeps chosen prices as the supplier's: what purchase orders start from, and for board what
   * estimators quote from. One price an item, by `seq`.
   */
  Rpc.make("keepSupplierRequestPrices", {
    payload: { requestNo: PositiveInt, seqs: Schema.Array(PositiveInt) },
    success: Schema.Array(SupplierRequestChoice),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, Forbidden]),
  }),
  /**
   * Raises a purchase order to the supplier at the chosen prices, one price an item, by `seq`.
   * Everything on it must be the same kind of thing (`SupplierRequestChoice.orderType`). With
   * `keepPrices` they are kept as the supplier's too, as `keepSupplierRequestPrices` does.
   */
  Rpc.make("raiseSupplierRequestOrder", {
    payload: {
      requestNo: PositiveInt,
      lines: Schema.Array(
        Schema.Struct({
          seq: PositiveInt,
          /** Another quantity than the one priced, counted as it was. */
          quantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
        }),
      ),
      dueOn: Schema.optionalKey(IsoDate),
      keepPrices: Schema.optionalKey(Schema.Boolean),
    },
    success: SupplierRequestOrder,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
      Forbidden,
    ]),
  }),
  Rpc.make("cancelSupplierRequest", {
    payload: { requestNo: PositiveInt },
    success: SupplierRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
