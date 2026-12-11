import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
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
 * Sales orders: a header per customer order with numbered lines (one part each) and extra
 * charges. A manufactured line owns a works order (see `Production.ts`); despatch keeps
 * `despatchedQty` in step.
 */

/**
 * How a line is fulfilled. `sales_and_works` makes and sells, `works_only` makes without
 * invoicing, `sales_only` sells existing stock, `bought_in` is bought from a supplier, `stock`
 * is a stock line.
 */
export const SalesOrderType = Schema.Literals([
  "sales_and_works",
  "works_only",
  "sales_only",
  "bought_in",
  "stock",
]);
export type SalesOrderType = typeof SalesOrderType.Type;

/** Order types a user picks when converting a quote; bought-in specs are detected. */
export const SalesOrderEntryType = Schema.Literals(["sales_and_works", "works_only", "sales_only"]);
export type SalesOrderEntryType = typeof SalesOrderEntryType.Type;

export const SalesOrderStatus = Schema.Literals(["open", "complete", "cancelled"]);
export type SalesOrderStatus = typeof SalesOrderStatus.Type;

// ---------------------------------------------------------------------------------------
// Outputs

export class SalesOrderLine extends Schema.Class<SalesOrderLine>("SalesOrderLine")({
  id: RowId,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  partId: RowId,
  partNo: Schema.String,
  /** The spec and version the part was made from; null for non-finished parts. */
  specNo: Schema.NullOr(Schema.Int),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  orderType: SalesOrderType,
  quantity: Schema.Number,
  /** Selling price per `priceUnitCode` (EAC = each, THO = per thousand, LOT = the line). */
  price: Schema.Number,
  priceUnitCode: Code,
  /** Cost per each, from the spec's quantity breaks. */
  costPrice: Schema.Number,
  /** quantity / unit per-value x price (LOT: price). */
  lineValue: Schema.Number,
  dueOn: IsoDate,
  planOn: Schema.NullOr(IsoDate),
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryRef: Schema.String,
  despatchedQty: Schema.Number,
  outstandingQty: Schema.Number,
  status: SalesOrderStatus,
  worksOrderNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
}) {}

export class SalesOrderCharge extends Schema.Class<SalesOrderCharge>("SalesOrderCharge")({
  id: RowId,
  description: Schema.String,
  value: Schema.Number,
  /** Invoiced with every despatch (pallets) rather than once (tooling). */
  recurring: Schema.Boolean,
  invoiced: Schema.Boolean,
}) {}

export class SalesOrderSummary extends Schema.Class<SalesOrderSummary>("SalesOrderSummary")({
  orderNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  orderDate: IsoDate,
  customerPo: Schema.String,
  status: SalesOrderStatus,
  lineCount: Schema.Int,
  /** Value of the lines not cancelled. */
  orderValue: Schema.Number,
  /** Value still to despatch on open lines. */
  outstandingValue: Schema.Number,
  /** Earliest due date of an open line. */
  nextDueOn: Schema.NullOr(IsoDate),
  createdAt: Schema.Date,
}) {}

export class SalesOrder extends Schema.Class<SalesOrder>("SalesOrder")({
  orderNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  specialInstructions: Schema.String,
  status: SalesOrderStatus,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
  lines: Schema.Array(SalesOrderLine),
  charges: Schema.Array(SalesOrderCharge),
}) {}

/** The result of adding a line: the whole order and the new line. */
export class SalesOrderLineCreated extends Schema.Class<SalesOrderLineCreated>(
  "SalesOrderLineCreated",
)({
  order: SalesOrder,
  line: SalesOrderLine,
}) {}

// ---------------------------------------------------------------------------------------
// Inputs

export const ListSalesOrdersInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(SalesOrderStatus),
  /** Order date range, inclusive. */
  fromDate: Schema.optionalKey(IsoDate),
  toDate: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListSalesOrdersInput = typeof ListSalesOrdersInput.Type;

export const ListOrderLinesInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  /** Every version of a spec (order history by spec). */
  specNo: Schema.optionalKey(PositiveInt),
  status: Schema.optionalKey(SalesOrderStatus),
  /** Open lines with quantity left to despatch. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Order date range (orders by date). */
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListOrderLinesInput = typeof ListOrderLinesInput.Type;

export const CreateOrderFromSpecInput = Schema.Struct({
  specNo: PositiveInt,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
  /** Add the line to this open order of the spec's customer; omit for a new order. */
  orderNo: Schema.optionalKey(PositiveInt),
  quantity: Positive,
  /** Defaults to the spec break for this quantity, then the customer's price bands. */
  price: Schema.optionalKey(NonNegative),
  /** Defaults to the spec version's price unit. */
  priceUnitCode: Schema.optionalKey(Code),
  /** Defaults to sales_and_works; bought-in specs always become `bought_in`. */
  orderType: Schema.optionalKey(SalesOrderEntryType),
  dueOn: IsoDate,
  /** Defaults to the due date unless sales only. */
  planOn: Schema.optionalKey(IsoDate),
  /** New orders only; defaults to today. */
  orderDate: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  /** New orders only; defaults to the spec's delivery address. */
  deliveryAddressId: Schema.optionalKey(RowId),
  specialInstructions: Schema.optionalKey(Schema.String),
  /** Defaults to the spec version's description. */
  description: Schema.optionalKey(Schema.String),
});
export type CreateOrderFromSpecInput = typeof CreateOrderFromSpecInput.Type;

export const AddOrderLineInput = Schema.Struct({
  orderNo: PositiveInt,
  /** A finished part of the order's customer. */
  partId: RowId,
  quantity: Positive,
  /** Defaults to the customer's price bands for the part. */
  price: Schema.optionalKey(NonNegative),
  dueOn: IsoDate,
  planOn: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  /** Raise a works order with the spec version's route (default false: sell from stock). */
  createWorksOrder: Schema.optionalKey(Schema.Boolean),
});
export type AddOrderLineInput = typeof AddOrderLineInput.Type;

export const UpdateSalesOrderInput = Schema.Struct({
  orderNo: PositiveInt,
  /** Copied onto the order's open lines. */
  customerPo: Schema.optionalKey(Schema.String),
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  specialInstructions: Schema.optionalKey(Schema.String),
});
export type UpdateSalesOrderInput = typeof UpdateSalesOrderInput.Type;

export const UpdateOrderLineInput = Schema.Struct({
  lineId: RowId,
  /** Not below the despatched quantity; flows to an unstarted works order. */
  quantity: Schema.optionalKey(Positive),
  price: Schema.optionalKey(NonNegative),
  /** Flows to an unstarted works order. */
  dueOn: Schema.optionalKey(IsoDate),
  planOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
});
export type UpdateOrderLineInput = typeof UpdateOrderLineInput.Type;

export const SalesOrderChargeInput = Schema.Struct({
  description: Schema.NonEmptyString,
  value: Schema.Number,
  recurring: Schema.optionalKey(Schema.Boolean),
});
export type SalesOrderChargeInput = typeof SalesOrderChargeInput.Type;

export const SetOrderChargesInput = Schema.Struct({
  orderNo: PositiveInt,
  /** Replaces the charges not yet invoiced; invoiced charges are kept. */
  charges: Schema.Array(SalesOrderChargeInput),
});
export type SetOrderChargesInput = typeof SetOrderChargesInput.Type;

// ---------------------------------------------------------------------------------------
// The group

const OrderWriteError = Schema.Union([
  NotFound,
  InvalidState,
  ValidationFailed,
  UnknownReference,
  AlreadyExists,
]);

export class SalesOrderRpcs extends RpcGroup.make(
  Rpc.make("listSalesOrders", {
    payload: ListSalesOrdersInput,
    success: Schema.Array(SalesOrderSummary),
  }),
  Rpc.make("listOrderLines", {
    payload: ListOrderLinesInput,
    success: Schema.Array(SalesOrderLine),
  }),
  Rpc.make("getSalesOrder", {
    payload: { orderNo: PositiveInt },
    success: SalesOrder,
    error: NotFound,
  }),
  Rpc.make("createOrderFromSpec", {
    payload: CreateOrderFromSpecInput,
    success: SalesOrderLineCreated,
    error: OrderWriteError,
  }),
  Rpc.make("addOrderLine", {
    payload: AddOrderLineInput,
    success: SalesOrderLineCreated,
    error: OrderWriteError,
  }),
  Rpc.make("updateSalesOrder", {
    payload: UpdateSalesOrderInput,
    success: SalesOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("updateOrderLine", {
    payload: UpdateOrderLineInput,
    success: SalesOrderLine,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("cancelOrderLine", {
    payload: { lineId: RowId },
    success: SalesOrderLine,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("setOrderCharges", {
    payload: SetOrderChargesInput,
    success: Schema.Array(SalesOrderCharge),
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
