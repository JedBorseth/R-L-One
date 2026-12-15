import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Paging,
  Positive,
  PrintedAddress,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import { CreditStatus } from "./Customer.ts";
import { DeliveryMethod, DeliveryTerms, DeliveryTermsInput, StopDelivery } from "./Delivery.ts";
import { InvoiceStatus } from "./Invoice.ts";
import { despatchStatuses } from "./literals.ts";

/**
 * Despatch: ship finished stock against open order lines of one customer. A despatch note
 * (the BOL) takes the stock off pallets, closes fully shipped lines and raises its invoice in
 * one transaction. The two are numbered apart: BOLs 600001+, invoices 500000+.
 */

/** BOL number. One brought over from OrderlineBOX shares its number with its invoice. */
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
  /**
   * The customer's credit status, so the shipper sees an account on stop (despatch refuses it)
   * or over its limit before choosing its lines (docs/quote-to-invoice-gaps.md 6.7). Null for
   * staff without `contacts.view`, who also get `deliveryAddressCity` as "".
   */
  creditStatus: Schema.NullOr(CreditStatus),
  /** The line's customer PO, or the order's when the line has none. */
  customerPo: Schema.String,
  /** Where the order delivers; null for the account's own address. */
  deliveryAddressId: Schema.NullOr(RowId),
  /** The delivery address's name ("" when it has none); null for the account's own address. */
  deliveryAddressName: Schema.NullOr(Schema.String),
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressCity: Schema.NullOr(Schema.String),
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
   * balance (capped at the line's) as `outstanding`, then one row (`unscheduled`) for any
   * quantity no instalment calls off; a line without a schedule shows one row.
   */
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  /** The part of a line with a call-off schedule that no instalment calls off. */
  unscheduled: Schema.Boolean,
  /**
   * The most that may ship against the order line now (whatever the call-off): what is left of
   * its quantity plus the over/under allowance (`overUnderPct`, from the quoting settings).
   */
  maxQuantity: Schema.Number,
  /** How far over the order quantity a line may ship, in percent: 0 for an exact-quantity line. */
  overUnderPct: Schema.Number,
  /** The customer takes exactly the quantity ordered (the order line's Exact Qty?). */
  exactQty: Schema.Boolean,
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
   * earliest instalment still outstanding; null delivers quantity no instalment calls off.
   */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Pallets to take the stock from; their quantities must add up to `quantity`. Omit to
   * take the line's job pallets first, then free pallets of the part, oldest first.
   */
  pallets: Schema.optionalKey(Schema.Array(DespatchPalletInput).check(Schema.isMinLength(1))),
});
export type DespatchLineInput = typeof DespatchLineInput.Type;

export const CreateDespatchPayload = Schema.Struct({
  customerCode: AccountCode,
  /**
   * Where the goods go. Defaults to the lines' delivery address: every line's order must
   * deliver to the same address (or all to the account's own), and when they deliver to one
   * this must be it.
   */
  deliveryAddressId: Schema.optionalKey(RowId),
  /** Defaults to today. Also the invoice date. */
  despatchDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
  haulier: Schema.optionalKey(Schema.String),
  /**
   * The delivery method, window, freight terms and call-ahead. Each defaults to the
   * customer's.
   */
  ...DeliveryTermsInput,
  /**
   * Print the despatch note blind: without RL Packaging's name, logo or address, for goods
   * shipped on the customer's behalf. Default false; `setDespatchBlind` changes it later.
   * Needs a delivery address with a name: a blind note never names the customer.
   */
  blind: Schema.optionalKey(Schema.Boolean),
  /** The consignment's gross and net weight (lb) and volume (ft³), printed on the invoice. */
  grossWeight: Schema.optionalKey(NonNegative),
  netWeight: Schema.optionalKey(NonNegative),
  volume: Schema.optionalKey(NonNegative),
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
  /** The order line's Disposable Pallets?: the goods go on one-way pallets. */
  disposablePallets: Schema.Boolean,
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
  /** The carrier's name when a carrier takes it. */
  haulier: Schema.String,
  /** How it goes, copied from the customer when it was made (docs/transport.md). */
  ...DeliveryTerms.fields,
  /** Weights in lb and volume in ft³; null when not recorded. */
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  totalQuantity: Schema.Number,
  lineCount: Schema.Int,
  /** The invoice raised with the despatch, if any. */
  invoiceNo: Schema.NullOr(RowId),
  invoiceStatus: Schema.NullOr(InvoiceStatus),
  /** Null too for staff without `prices.view`. */
  invoiceTotal: Schema.NullOr(Schema.Number),
  createdAt: Schema.Date,
  /** The despatch note prints without RL Packaging's details. */
  blind: Schema.Boolean,
  /** When the signed proof of delivery was uploaded; null while there is none. */
  proofUploadedAt: Schema.NullOr(Schema.Date),
});
export type DespatchSummary = typeof DespatchSummary.Type;

/** File types a proof of delivery may be: a PDF scan or a photo. */
export const ProofContentType = Schema.Literals([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
export type ProofContentType = typeof ProofContentType.Type;

/** The largest proof of delivery file, in bytes (5 MB). */
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

/** The signed proof of delivery stored against a despatch note, without its content. */
export const ProofOfDelivery = Schema.Struct({
  fileName: Schema.String,
  contentType: ProofContentType,
  sizeBytes: Schema.Int,
  /** The name of the member of staff who uploaded it. */
  uploadedBy: Schema.NullOr(Schema.String),
  uploadedAt: Schema.Date,
});
export type ProofOfDelivery = typeof ProofOfDelivery.Type;

/** The proof of delivery with its content, to view or download. */
export const ProofOfDeliveryFile = Schema.Struct({
  ...ProofOfDelivery.fields,
  data: Schema.Uint8ArrayFromBase64,
});
export type ProofOfDeliveryFile = typeof ProofOfDeliveryFile.Type;

export const UploadProofOfDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  fileName: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  contentType: ProofContentType,
  /** The file's bytes (base64 on the wire), at most `PROOF_MAX_BYTES`. */
  data: Schema.Uint8ArrayFromBase64,
});
export type UploadProofOfDeliveryPayload = typeof UploadProofOfDeliveryPayload.Type;

/**
 * A despatch line asks for more than the order line may still take: its outstanding quantity
 * plus the over/under allowance on the order quantity.
 */
export class OverShipment extends Schema.TaggedError<OverShipment>()("OverShipment", {
  orderNo: Schema.Number,
  lineNo: Schema.Number,
  requested: Schema.Number,
  /** The most this despatch may ship against the line. */
  allowed: Schema.Number,
  orderedQty: Schema.Number,
  overUnderPct: Schema.Number,
}) {}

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

/**
 * Staff without `contacts.view` get both addresses with only their names, and the delivery
 * instructions without phone numbers or emails.
 */
export const DespatchDetail = Schema.Struct({
  ...DespatchSummary.fields,
  deliveryAddress: Schema.NullOr(DespatchAddress),
  /** The customer's account (invoice) address; the goods go here when `deliveryAddress` is null. */
  invoiceAddress: PrintedAddress,
  /** The customer's standing delivery instructions, printed on the despatch note. */
  deliveryInstructions: Schema.String,
  lines: Schema.Array(DespatchLine),
  proofOfDelivery: Schema.NullOr(ProofOfDelivery),
  /** The driver's record of the delivery, from driver mode; null until then. */
  delivery: Schema.NullOr(StopDelivery),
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
  /** Only confirmed despatches with no proof of delivery uploaded yet. */
  missingProof: Schema.optionalKey(Schema.Boolean),
  deliveryMethod: Schema.optionalKey(DeliveryMethod),
  ...Paging,
});
export type ListDespatchesPayload = typeof ListDespatchesPayload.Type;

/**
 * Change how a confirmed despatch goes: its delivery terms and carrier. Fields left out stay
 * as they are.
 */
export const SetDespatchDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  ...DeliveryTermsInput,
  haulier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type SetDespatchDeliveryPayload = typeof SetDespatchDeliveryPayload.Type;

/**
 * Despatch notes: what can ship, shipping it (with its invoice), cancelling, printing blind,
 * and the signed proof of delivery.
 */
export class DespatchRpcs extends RpcGroup.make(
  Rpc.make("listDespatchableLines", {
    payload: ListDespatchableLinesPayload,
    success: Schema.Array(DespatchableLine),
  }),
  Rpc.make("createDespatch", {
    payload: CreateDespatchPayload,
    success: DespatchDetail,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      InsufficientStock,
      OverShipment,
    ]),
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
  Rpc.make("setDespatchBlind", {
    payload: { despatchNo: DespatchNo, blind: Schema.Boolean },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("setDespatchDelivery", {
    payload: SetDespatchDeliveryPayload,
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("uploadProofOfDelivery", {
    payload: UploadProofOfDeliveryPayload,
    success: ProofOfDelivery,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("getProofOfDelivery", {
    payload: { despatchNo: DespatchNo },
    success: ProofOfDeliveryFile,
    error: NotFound,
  }),
).middleware(Authentication) {}
