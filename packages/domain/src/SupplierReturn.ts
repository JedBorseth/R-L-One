import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  InvalidState,
  IsoDate,
  NotFound,
  Paging,
  Positive,
  PositiveInt,
  RowId,
  ValidationFailed,
} from "./Common.ts";

/**
 * Supplier returns (OrderlineBOX `PCKt001err` Return, report `PCKp062` Supplier Returns):
 * goods sent back to the supplier from a goods receipt line. A whole receipt booked by
 * mistake is reversed with `cancelGoodsReceipt` instead.
 */

/** A return of part of a receipt line. */
export class SupplierReturn extends Schema.Class<SupplierReturn>("SupplierReturn")({
  /** The return number. */
  id: RowId,
  grnNo: PositiveInt,
  grnLineId: RowId,
  poNo: PositiveInt,
  poLineId: RowId,
  lineNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  unitCode: Schema.String,
  quantity: Schema.Number,
  /** The goods stayed in stock: the return only records what to claim credit for. */
  retainStock: Schema.Boolean,
  /** The PO line reopened for the supplier to send the goods again. */
  expectReplacement: Schema.Boolean,
  /** The returns note (OrderlineBOX `narrative`). */
  reason: Schema.String,
  returnedOn: IsoDate,
  /** The supplier's delivery note number on the receipt ("" none), and when it came in. */
  supplierAdviceNo: Schema.String,
  receivedOn: IsoDate,
  /** The quantity at the PO price, in the PO's currency; `null` without `costs.view`. */
  value: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** How much of `quantity` the supplier had billed: a credit note is due for it. */
  billedQuantity: Schema.Number,
  /**
   * How much of `quantity` the supplier had credited before it went back (as damaged, wrong or
   * over-delivered goods): no credit is asked for it again.
   */
  creditedQuantity: Schema.Number,
  /** The supplier invoices that billed it, the last matched first; `value` as they billed it. */
  billedOn: Schema.Array(
    Schema.Struct({
      invoiceId: RowId,
      invoiceNo: Schema.String,
      quantity: Schema.Number,
      /** `null` without `costs.view`. */
      value: Schema.NullOr(Schema.Number),
      /** The expense account it was charged to. */
      nominal: Schema.String,
    }),
  ),
  /** The follow-up still asking the supplier for credit; `null` when none is open. */
  creditFollowUpId: Schema.NullOr(RowId),
  /** Set when it was cancelled as recorded by mistake: it counts for nothing. */
  cancelledAt: Schema.NullOr(Schema.Date),
  cancelledByName: Schema.NullOr(Schema.String),
  cancelReason: Schema.String,
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
}) {}

export class SupplierReturnRpcs extends RpcGroup.make(
  Rpc.make("returnToSupplier", {
    payload: {
      grnLineId: RowId,
      quantity: Positive.check(atMost("quantity")),
      /**
       * Keep the goods in stock and record the return for a credit only (OrderlineBOX "Retain
       * Stock"). Otherwise the quantity comes off the receipt's pallets and off the PO line.
       */
      retainStock: Schema.optionalKey(Schema.Boolean),
      /**
       * Reopen the PO line for the supplier to send the goods again. Otherwise the line keeps
       * its state and a follow-up asks the supplier for credit; goods already on a supplier
       * invoice get one either way. Not with `retainStock`.
       */
      expectReplacement: Schema.optionalKey(Schema.Boolean),
      reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
      /** Default today. */
      returnedOn: Schema.optionalKey(IsoDate),
    },
    success: SupplierReturn,
    /**
     * InvalidState: the receipt is cancelled, its stock is no longer on its pallets, the
     * quantity is more than is left of the receipt line, or the line pays for outwork or a back-to-back job (cancel the receipt instead).
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Undo a return recorded by mistake: the goods go back on the pallets they came off and onto
   * the PO line, and its credit follow-up is cleared. It stays listed, with the reason.
   */
  Rpc.make("cancelSupplierReturn", {
    payload: {
      id: RowId,
      reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    },
    success: SupplierReturn,
    /**
     * InvalidState: already cancelled, the supplier's credit has been dealt with (its follow-up
     * is cleared), or the replacement has come in.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("listSupplierReturns", {
    payload: {
      /** One return, for its returns note. */
      id: Schema.optionalKey(RowId),
      supplierCode: Schema.optionalKey(AccountCode),
      grnNo: Schema.optionalKey(PositiveInt),
      poNo: Schema.optionalKey(PositiveInt),
      returnedFrom: Schema.optionalKey(IsoDate),
      returnedTo: Schema.optionalKey(IsoDate),
      /** Only cancelled returns (true), or only live ones (false). */
      cancelled: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(SupplierReturn),
  }),
).middleware(Authentication) {}
