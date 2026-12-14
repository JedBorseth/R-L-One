import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NotFound,
  Paging,
  Positive,
  PrintedAddress,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import { InvoiceStatus } from "./Invoice.ts";
import { despatchStatuses } from "./literals.ts";

/**
 * Despatch: ship finished stock against open order lines of one customer. A despatch note
 * takes the stock off pallets, closes fully shipped lines and raises the invoice with the
 * same number (500000+) in one transaction.
 */

/** Despatch note number; the invoice it raised has the same number. */
export const DespatchNo = RowId;

export const DespatchStatus = Schema.Literals(despatchStatuses);
export type DespatchStatus = typeof DespatchStatus.Type;

/** An open order line with the stock that could ship against it (delivery requirements). */
export const DespatchableLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The line's customer PO, or the order's when the line has none. */
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  dueOn: IsoDate,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  outstanding: Schema.Number,
  worksOrderNo: Schema.NullOr(RowId),
  /** On open pallets of the line's job. */
  allocatedStock: Schema.Number,
  /** On open pallets of the part not allocated to any job. */
  freeStock: Schema.Number,
  /**
   * The call-off instalment this row is for. A line with a call-off schedule shows one row
   * per instalment still to deliver, with that instalment's date as `dueOn` and its
   * balance (capped at the line's) as `outstanding`; a line without one shows one row.
   */
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
});
export type DespatchableLine = typeof DespatchableLine.Type;

export const ListDespatchableLinesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  /** Lines due on or before this date. */
  dueTo: Schema.optionalKey(IsoDate),
  /** Also list lines with no stock to ship. Default false. */
  includeWithoutStock: Schema.optionalKey(Schema.Boolean),
  ...Paging,
});
export type ListDespatchableLinesPayload = typeof ListDespatchableLinesPayload.Type;

export const DespatchPalletInput = Schema.Struct({
  palletId: RowId,
  quantity: Positive,
});

export const DespatchLineInput = Schema.Struct({
  salesOrderLineId: RowId,
  quantity: Positive,
  /** Close the order line even if less than outstanding ships. */
  completeLine: Schema.optionalKey(Schema.Boolean),
  /**
   * The call-off instalment this delivers. Omit for a line with a schedule to deliver its
   * earliest instalment still outstanding.
   */
  callOffId: Schema.optionalKey(RowId),
  /**
   * Pallets to take the stock from; their quantities must add up to `quantity`. Omit to
   * take the line's job pallets first, then free pallets of the part, oldest first.
   */
  pallets: Schema.optionalKey(Schema.Array(DespatchPalletInput).check(Schema.isMinLength(1))),
});
export type DespatchLineInput = typeof DespatchLineInput.Type;

export const CreateDespatchPayload = Schema.Struct({
  customerCode: AccountCode,
  deliveryAddressId: Schema.optionalKey(RowId),
  /** Defaults to today. Also the invoice date. */
  despatchDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
  haulier: Schema.optionalKey(Schema.String),
  /** A retried request with the same key returns the despatch already made. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
  lines: Schema.Array(DespatchLineInput).check(Schema.isMinLength(1)),
});
export type CreateDespatchPayload = typeof CreateDespatchPayload.Type;

export const DespatchPallet = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
});

export const DespatchLine = Schema.Struct({
  id: RowId,
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerPo: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  /** The customer's own part number for the line. */
  customerRef: Schema.String,
  description: Schema.String,
  dueOn: IsoDate,
  /** The order line's quantity. */
  orderedQty: Schema.Number,
  quantity: Schema.Number,
  /** This despatch closed the order line. */
  completeLine: Schema.Boolean,
  /** The call-off instalment delivered, if the line has a schedule. */
  callOff: Schema.NullOr(
    Schema.Struct({ id: RowId, seq: Schema.Int, dueOn: IsoDate, reference: Schema.String }),
  ),
  pallets: Schema.Array(DespatchPallet),
});
export type DespatchLine = typeof DespatchLine.Type;

export const DespatchSummary = Schema.Struct({
  despatchNo: DespatchNo,
  status: DespatchStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  despatchDate: IsoDate,
  narrative: Schema.String,
  haulier: Schema.String,
  totalQuantity: Schema.Number,
  lineCount: Schema.Int,
  /** The invoice raised with the despatch (same number), if any. */
  invoiceNo: Schema.NullOr(RowId),
  invoiceStatus: Schema.NullOr(InvoiceStatus),
  invoiceTotal: Schema.NullOr(Schema.Number),
  createdAt: Schema.Date,
});
export type DespatchSummary = typeof DespatchSummary.Type;

/** Where the goods went, for the bill of lading. */
export const DespatchAddress = Schema.Struct({
  id: RowId,
  number: Schema.Int,
  name: Schema.String,
  addressLines: Schema.Array(Schema.String),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
});

export const DespatchDetail = Schema.Struct({
  ...DespatchSummary.fields,
  deliveryAddress: Schema.NullOr(DespatchAddress),
  /** The customer's account (invoice) address; the goods go here when `deliveryAddress` is null. */
  invoiceAddress: PrintedAddress,
  /** The customer's standing delivery instructions, printed on the despatch note. */
  deliveryInstructions: Schema.String,
  lines: Schema.Array(DespatchLine),
});
export type DespatchDetail = typeof DespatchDetail.Type;

export const ListDespatchesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(DespatchStatus),
  /** Despatches with a line of this sales order. */
  orderNo: Schema.optionalKey(RowId),
  /** Despatch dates from/to, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListDespatchesPayload = typeof ListDespatchesPayload.Type;

/** Despatch notes: what can ship, shipping it (with its invoice), and cancelling. */
export class DespatchRpcs extends RpcGroup.make(
  Rpc.make("listDespatchableLines", {
    payload: ListDespatchableLinesPayload,
    success: Schema.Array(DespatchableLine),
  }),
  Rpc.make("createDespatch", {
    payload: CreateDespatchPayload,
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, InsufficientStock]),
  }),
  Rpc.make("cancelDespatch", {
    payload: { despatchNo: DespatchNo, reason: Schema.NonEmptyString },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listDespatches", {
    payload: ListDespatchesPayload,
    success: Schema.Array(DespatchSummary),
  }),
  Rpc.make("getDespatch", {
    payload: { despatchNo: DespatchNo },
    success: DespatchDetail,
    error: NotFound,
  }),
).middleware(Authentication) {}
