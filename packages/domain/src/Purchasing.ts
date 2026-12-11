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
  Paging,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Purchasing: purchase orders of four types (sundry, board, stocked product, back-to-back),
 * their lines with the open / part received / complete states, and goods receipts (GRNs).
 */

/** Sets the PO number series: board 70xxx, sundry 50xxx, the two bought-in types 40xxx. */
export const PurchaseOrderType = Schema.Literals([
  "sundry",
  "board",
  "stocked_product",
  "back_to_back",
]);
export type PurchaseOrderType = typeof PurchaseOrderType.Type;

export const PurchaseOrderCategory = Schema.Literals([
  "raw_material",
  "out_work",
  "bought_in",
  "sundries",
]);
export type PurchaseOrderCategory = typeof PurchaseOrderCategory.Type;

/** `complete` once every line is complete or cancelled; `cancelled` when all are cancelled. */
export const PurchaseOrderStatus = Schema.Literals(["open", "complete", "cancelled"]);
export type PurchaseOrderStatus = typeof PurchaseOrderStatus.Type;

export const PurchaseOrderLineStatus = Schema.Literals([
  "open",
  "part_received",
  "complete",
  "cancelled",
]);
export type PurchaseOrderLineStatus = typeof PurchaseOrderLineStatus.Type;

/** `per_unit`: quantity / unit per-value x price. `per_msf` (board): per 1000 ft² of sheet. */
export const PurchasePriceBasis = Schema.Literals(["per_unit", "per_msf"]);
export type PurchasePriceBasis = typeof PurchasePriceBasis.Type;

export const PurchaseDeliverTo = Schema.Literals(["company", "customer"]);
export type PurchaseDeliverTo = typeof PurchaseDeliverTo.Type;

const purchaseOrderLineFields = {
  id: RowId,
  poNo: PositiveInt,
  lineNo: PositiveInt,
  /** `null`: a non-stocked sundry line. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.String,
  price: Schema.Number,
  priceBasis: PurchasePriceBasis,
  sheetFt2: Schema.NullOr(Schema.Number),
  discountPct: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  worksOrderNo: Schema.NullOr(Schema.Int),
  salesOrderLineId: Schema.NullOr(RowId),
  receivedQty: Schema.Number,
  /** Quantity still to come; 0 once the line is complete or cancelled. */
  outstandingQty: Schema.Number,
  status: PurchaseOrderLineStatus,
  completedAt: Schema.NullOr(Schema.Date),
  /** Line value after discount. */
  value: Schema.Number,
};

export class PurchaseOrderLine extends Schema.Class<PurchaseOrderLine>("PurchaseOrderLine")(
  purchaseOrderLineFields,
) {}

/** A PO line with its order's header fields, for the order book and chase lists. */
export class PurchaseOrderBookLine extends Schema.Class<PurchaseOrderBookLine>(
  "PurchaseOrderBookLine",
)({
  ...purchaseOrderLineFields,
  poType: PurchaseOrderType,
  category: PurchaseOrderCategory,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
}) {}

const purchaseOrderHeaderFields = {
  poNo: PositiveInt,
  type: PurchaseOrderType,
  category: PurchaseOrderCategory,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierAddressId: Schema.NullOr(RowId),
  deliverTo: PurchaseDeliverTo,
  customerDeliveryAddressId: Schema.NullOr(RowId),
  salesOrderNo: Schema.NullOr(Schema.Int),
  orderDate: IsoDate,
  currencyCode: Schema.String,
  notes: Schema.String,
  status: PurchaseOrderStatus,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
  /** Sum of the values of lines that are not cancelled. */
  totalValue: Schema.Number,
};

export class PurchaseOrderSummary extends Schema.Class<PurchaseOrderSummary>(
  "PurchaseOrderSummary",
)({
  ...purchaseOrderHeaderFields,
  lineCount: Schema.Int,
  /** True while any line is open or part received. */
  outstanding: Schema.Boolean,
}) {}

export class GoodsReceiptSummary extends Schema.Class<GoodsReceiptSummary>("GoodsReceiptSummary")({
  grnNo: PositiveInt,
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierAdviceNo: Schema.String,
  receivedOn: IsoDate,
  createdAt: Schema.Date,
  lineCount: Schema.Int,
  totalQuantity: Schema.Number,
}) {}

export class GoodsReceiptLine extends Schema.Class<GoodsReceiptLine>("GoodsReceiptLine")({
  id: RowId,
  poLineId: RowId,
  lineNo: PositiveInt,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  markComplete: Schema.Boolean,
  /** Pallets the receipt put into stock (none for a non-stocked line). */
  palletIds: Schema.Array(RowId),
}) {}

export class GoodsReceipt extends Schema.Class<GoodsReceipt>("GoodsReceipt")({
  grnNo: PositiveInt,
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierAdviceNo: Schema.String,
  receivedOn: IsoDate,
  createdAt: Schema.Date,
  lines: Schema.Array(GoodsReceiptLine),
}) {}

export class PurchaseOrder extends Schema.Class<PurchaseOrder>("PurchaseOrder")({
  ...purchaseOrderHeaderFields,
  lines: Schema.Array(PurchaseOrderLine),
  receipts: Schema.Array(GoodsReceiptSummary),
}) {}

/** A new PO line. Defaults come from the part (description, unit, sheet area). */
export const NewPurchaseOrderLine = Schema.Struct({
  /** Board PO: a board part. Stocked product: a finished part. Sundry: none or an `other` part. */
  partId: Schema.optionalKey(RowId),
  description: Schema.optionalKey(Schema.String),
  quantity: Positive,
  unitCode: Schema.optionalKey(Code),
  price: Schema.optionalKey(NonNegative),
  /** Board lines are `per_msf`, every other line `per_unit`. */
  priceBasis: Schema.optionalKey(PurchasePriceBasis),
  /** Board lines: area of one sheet; defaults to the part's deckle x chop. */
  sheetFt2: Schema.optionalKey(Positive),
  discountPct: Schema.optionalKey(NonNegative),
  dueOn: Schema.optionalKey(IsoDate),
  /** Job board: the job the board is for; received pallets are allocated to it. */
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** Back-to-back lines: the sales order line being bought for. */
  salesOrderLineId: Schema.optionalKey(RowId),
});
export type NewPurchaseOrderLine = typeof NewPurchaseOrderLine.Type;

export const GoodsReceiptPalletInput = Schema.Struct({
  quantity: Positive,
  palletTypeCode: Schema.optionalKey(Code),
  locationCode: Schema.optionalKey(Code),
});

export const GoodsReceiptLineInput = Schema.Struct({
  poLineId: RowId,
  quantity: Positive,
  /** Close the line even if less than the outstanding quantity arrived. */
  markComplete: Schema.optionalKey(Schema.Boolean),
  /** How the quantity is split over pallets (must add up to it); default one pallet. */
  pallets: Schema.optionalKey(Schema.Array(GoodsReceiptPalletInput)),
});

/** Purchase orders and goods-in. */
export class PurchasingRpcs extends RpcGroup.make(
  Rpc.make("listPurchaseOrders", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      type: Schema.optionalKey(PurchaseOrderType),
      category: Schema.optionalKey(PurchaseOrderCategory),
      status: Schema.optionalKey(PurchaseOrderStatus),
      /** Only POs with an open or part-received line. */
      outstandingOnly: Schema.optionalKey(Schema.Boolean),
      salesOrderNo: Schema.optionalKey(Schema.Int),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
      ...Paging,
    },
    success: Schema.Array(PurchaseOrderSummary),
  }),
  Rpc.make("listPurchaseOrderLines", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      poNo: Schema.optionalKey(PositiveInt),
      type: Schema.optionalKey(PurchaseOrderType),
      category: Schema.optionalKey(PurchaseOrderCategory),
      partId: Schema.optionalKey(RowId),
      worksOrderNo: Schema.optionalKey(Schema.Int),
      status: Schema.optionalKey(PurchaseOrderLineStatus),
      /** Only open and part-received lines. */
      outstandingOnly: Schema.optionalKey(Schema.Boolean),
      dueFrom: Schema.optionalKey(IsoDate),
      dueTo: Schema.optionalKey(IsoDate),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
      ...Paging,
    },
    success: Schema.Array(PurchaseOrderBookLine),
  }),
  Rpc.make("getPurchaseOrder", {
    payload: { poNo: PositiveInt },
    success: PurchaseOrder,
    error: NotFound,
  }),
  Rpc.make("createPurchaseOrder", {
    payload: {
      type: PurchaseOrderType,
      /** Defaults by type: board raw_material, sundry sundries, the others bought_in. */
      category: Schema.optionalKey(PurchaseOrderCategory),
      supplierCode: AccountCode,
      supplierAddressId: Schema.optionalKey(RowId),
      deliverTo: Schema.optionalKey(PurchaseDeliverTo),
      /** Required when delivering to the customer. */
      customerDeliveryAddressId: Schema.optionalKey(RowId),
      /** Back-to-back: defaults to the sales order of the first line. */
      salesOrderNo: Schema.optionalKey(Schema.Int),
      orderDate: Schema.optionalKey(IsoDate),
      /** Defaults to the supplier's currency. */
      currencyCode: Schema.optionalKey(Code),
      notes: Schema.optionalKey(Schema.String),
      lines: Schema.optionalKey(Schema.Array(NewPurchaseOrderLine)),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  Rpc.make("updatePurchaseOrder", {
    payload: {
      poNo: PositiveInt,
      notes: Schema.optionalKey(Schema.String),
      supplierAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      deliverTo: Schema.optionalKey(PurchaseDeliverTo),
      customerDeliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      salesOrderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("addPurchaseOrderLine", {
    payload: { poNo: PositiveInt, line: NewPurchaseOrderLine },
    success: PurchaseOrderLine,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  Rpc.make("updatePurchaseOrderLine", {
    payload: {
      id: RowId,
      description: Schema.optionalKey(Schema.String),
      /** Never below the received quantity. On a complete line it needs `reopen: true`. */
      quantity: Schema.optionalKey(Positive),
      unitCode: Schema.optionalKey(Code),
      price: Schema.optionalKey(NonNegative),
      sheetFt2: Schema.optionalKey(Positive),
      discountPct: Schema.optionalKey(NonNegative),
      dueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
      worksOrderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      /** Reopen a complete line by raising its quantity above what was received. */
      reopen: Schema.optionalKey(Schema.Boolean),
    },
    success: PurchaseOrderLine,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  Rpc.make("completePurchaseOrderLine", {
    payload: { id: RowId },
    success: PurchaseOrderLine,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("cancelPurchaseOrderLine", {
    payload: { id: RowId },
    success: PurchaseOrderLine,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("receiveGoods", {
    payload: {
      poNo: PositiveInt,
      supplierAdviceNo: Schema.optionalKey(Schema.String),
      receivedOn: Schema.optionalKey(IsoDate),
      /** A retried request with the same key returns the GRN it already made. */
      idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
      lines: Schema.Array(GoodsReceiptLineInput).pipe(Schema.check(Schema.isMinLength(1))),
    },
    success: GoodsReceipt,
    error: Schema.Union([NotFound, UnknownReference, InvalidState, ValidationFailed]),
  }),
  Rpc.make("listGoodsReceipts", {
    payload: {
      poNo: Schema.optionalKey(PositiveInt),
      supplierCode: Schema.optionalKey(AccountCode),
      partId: Schema.optionalKey(RowId),
      receivedFrom: Schema.optionalKey(IsoDate),
      receivedTo: Schema.optionalKey(IsoDate),
      ...Paging,
    },
    success: Schema.Array(GoodsReceiptSummary),
  }),
  Rpc.make("getGoodsReceipt", {
    payload: { grnNo: PositiveInt },
    success: GoodsReceipt,
    error: NotFound,
  }),
).middleware(Authentication) {}
