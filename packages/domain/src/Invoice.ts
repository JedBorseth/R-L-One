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
  PrintedAddress,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Sales invoices and credit notes. A despatch raises an invoice with its own number
 * (500000+); manual invoices (700000+) and credit notes (900000+) have their own series.
 * Lifecycle: pending (raised, not yet sent) -> issued (final: corrections only by credit note)
 * -> posted (handed to accounting); void cancels a pending one. OrderlineBOX calls these
 * awaiting printing / printed / updated (docs/orderline-departures.md).
 */

/** Invoice, manual invoice or credit note number. Unique across the three series. */
export const InvoiceNo = RowId;

export const InvoiceType = Schema.Literals(["invoice", "manual_invoice", "credit_note"]);
export type InvoiceType = typeof InvoiceType.Type;

export const InvoiceStatus = Schema.Literals(["pending", "issued", "posted", "void"]);
export type InvoiceStatus = typeof InvoiceStatus.Type;

/** One line of an invoice or credit note. Money on credit notes is positive; the type gives the sign. */
export const InvoiceLine = Schema.Struct({
  id: RowId,
  lineNo: RowId,
  salesOrderLineId: Schema.NullOr(RowId),
  despatchLineId: Schema.NullOr(RowId),
  /** Credit notes: the invoice line this line credits. */
  creditedLineId: Schema.NullOr(RowId),
  /** Order charges: the charge this line bills. */
  salesOrderChargeId: Schema.NullOr(RowId),
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  goodsValue: Schema.Number,
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
  taxValue: Schema.Number,
  costPrice: Schema.Number,
  isCharge: Schema.Boolean,
});
export type InvoiceLine = typeof InvoiceLine.Type;

export const InvoiceSummary = Schema.Struct({
  invoiceNo: InvoiceNo,
  type: InvoiceType,
  status: InvoiceStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  invoiceDate: IsoDate,
  despatchNo: Schema.NullOr(RowId),
  salesOrderNo: Schema.NullOr(RowId),
  /** Credit notes: the invoice they credit. */
  creditedInvoiceNo: Schema.NullOr(RowId),
  customerPo: Schema.String,
  currencyCode: Schema.String,
  goodsTotal: Schema.Number,
  taxTotal: Schema.Number,
  total: Schema.Number,
  issuedAt: Schema.NullOr(Schema.Date),
  postedAt: Schema.NullOr(Schema.Date),
  postingRef: Schema.String,
  createdAt: Schema.Date,
});
export type InvoiceSummary = typeof InvoiceSummary.Type;

/**
 * One line of the tax summary a printed invoice shows. A combined tax code (GST + PST) gives
 * one line per component; any other code one line of its own.
 */
export const InvoiceTax = Schema.Struct({
  taxCode: Schema.NullOr(Schema.String),
  /** "GST", "PST", or the tax code's description ("HST 13%"); "No tax" without a code. */
  name: Schema.String,
  ratePct: Schema.Number,
  /** The goods the tax was charged on. */
  goodsValue: Schema.Number,
  taxValue: Schema.Number,
  /** Registration number to print with it; empty when none is set. */
  registrationNo: Schema.String,
});
export type InvoiceTax = typeof InvoiceTax.Type;

/** A price unit as printed: "per 1,000" for THO, "lot" for a lot price. */
export const InvoicePriceUnit = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
  /** Quantity one price covers; 0 = a lot price for the whole line. */
  perValue: Schema.Number,
});
export type InvoicePriceUnit = typeof InvoicePriceUnit.Type;

export const InvoiceDetail = Schema.Struct({
  ...InvoiceSummary.fields,
  /** The customer's account address: the invoice is addressed here. */
  invoiceAddress: PrintedAddress,
  /** Where the goods went; null means the account address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  paymentTerms: Schema.String,
  /** The customer's own tax (exemption) number. */
  customerTaxNumber: Schema.String,
  /** Tax by tax code, split into components, for the printed summary. */
  taxes: Schema.Array(InvoiceTax),
  /** The price units the lines use. */
  priceUnits: Schema.Array(InvoicePriceUnit),
  deliveryAddressId: Schema.NullOr(RowId),
  narrative: Schema.String,
  /** Credit notes: whether the goods come back (recorded only in Phase 1). */
  returnGoods: Schema.Boolean,
  lines: Schema.Array(InvoiceLine),
  /** Credit notes raised against this invoice (any status). */
  creditNotes: Schema.Array(InvoiceSummary),
});
export type InvoiceDetail = typeof InvoiceDetail.Type;

export const ListInvoicesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  type: Schema.optionalKey(InvoiceType),
  status: Schema.optionalKey(InvoiceStatus),
  /** Invoice dates from/to, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListInvoicesPayload = typeof ListInvoicesPayload.Type;

export const ManualInvoiceLineInput = Schema.Struct({
  /** Defaults to the part's description when a part is given. */
  description: Schema.String,
  quantity: Positive,
  price: NonNegative,
  /** Defaults to EAC (each). */
  priceUnitCode: Schema.optionalKey(Code),
  /** Defaults to the customer's tax code. */
  taxCode: Schema.optionalKey(Code),
  partId: Schema.optionalKey(RowId),
  costPrice: Schema.optionalKey(NonNegative),
});
export type ManualInvoiceLineInput = typeof ManualInvoiceLineInput.Type;

export const CreateManualInvoicePayload = Schema.Struct({
  customerCode: AccountCode,
  /** Defaults to today. */
  invoiceDate: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String),
  narrative: Schema.optionalKey(Schema.String),
  deliveryAddressId: Schema.optionalKey(RowId),
  lines: Schema.Array(ManualInvoiceLineInput).check(Schema.isMinLength(1)),
});
export type CreateManualInvoicePayload = typeof CreateManualInvoicePayload.Type;

export const CreditNoteLineInput = Schema.Struct({
  invoiceLineId: RowId,
  quantity: Positive,
});
export type CreditNoteLineInput = typeof CreditNoteLineInput.Type;

export const CreateCreditNotePayload = Schema.Struct({
  /** The issued or posted invoice (or manual invoice) to credit. */
  invoiceNo: InvoiceNo,
  narrative: Schema.String,
  /** Defaults to today. */
  creditDate: Schema.optionalKey(IsoDate),
  returnGoods: Schema.optionalKey(Schema.Boolean),
  lines: Schema.Array(CreditNoteLineInput).check(Schema.isMinLength(1)),
});
export type CreateCreditNotePayload = typeof CreateCreditNotePayload.Type;

const InvoiceNos = Schema.Array(InvoiceNo).check(Schema.isMinLength(1));

/**
 * Invoices and credit notes: lists, manual invoices, credits and the issue/post hand-off.
 * Despatch invoices are created and cancelled by `DespatchRpcs`.
 */
export class InvoiceRpcs extends RpcGroup.make(
  Rpc.make("listInvoices", {
    payload: ListInvoicesPayload,
    success: Schema.Array(InvoiceSummary),
  }),
  Rpc.make("getInvoice", {
    payload: { invoiceNo: InvoiceNo },
    success: InvoiceDetail,
    error: NotFound,
  }),
  Rpc.make("createManualInvoice", {
    payload: CreateManualInvoicePayload,
    success: InvoiceDetail,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("createCreditNote", {
    payload: CreateCreditNotePayload,
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Issue pending invoices: they become final (sent to the customer). */
  Rpc.make("issueInvoices", {
    payload: { invoiceNos: InvoiceNos },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("markInvoicesPosted", {
    payload: { invoiceNos: InvoiceNos, postingRef: Schema.String },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("voidInvoice", {
    payload: { invoiceNo: InvoiceNo, reason: Schema.NonEmptyString },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
