import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  PageRequest,
  Paging,
  Positive,
  PositiveInt,
  RowId,
  ValidationFailed,
} from "./Common.ts";

/**
 * Supplier invoice matching (OrderlineBOX `PCKt017` Allocate PO Invoice with `PCKt017d`
 * delivery charges and `PCKt017s` split receipts, report `PCKp066` Unallocated Purchase
 * Receipts). A supplier's invoice is matched to the goods receipts it bills; what is
 * received and not yet matched is the goods-received-not-invoiced accrual.
 *
 * Nothing is sent to an accounting system: whether supplier invoices are finally matched here
 * or in QuickBooks Online is open (go-live questionnaire A5). `markPurchaseInvoicesPosted`
 * records that accounting has keyed an invoice, as `markInvoicesPosted` does for sales.
 *
 * Every value here is a cost: the RPCs need `costs.view`.
 */

/** `entered` until accounting has keyed it; a `posted` invoice no longer changes. */
export const PurchaseInvoiceStatus = Schema.Literals(["entered", "posted"]);
export type PurchaseInvoiceStatus = typeof PurchaseInvoiceStatus.Type;

/** How far the invoiced value may differ from the received value without a confirmation. */
export const PURCHASE_INVOICE_TOLERANCE = 0.005;

/** A receipt line with a quantity no supplier invoice has been matched to yet. */
export class UnallocatedReceipt extends Schema.Class<UnallocatedReceipt>("UnallocatedReceipt")({
  grnLineId: RowId,
  grnNo: PositiveInt,
  receivedOn: IsoDate,
  supplierAdviceNo: Schema.String,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  poNo: PositiveInt,
  poLineId: RowId,
  lineNo: PositiveInt,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** Received on the receipt line, less what was returned out of stock. */
  receivedQty: Schema.Number,
  /** Already on supplier invoices. */
  allocatedQty: Schema.Number,
  /** Still to match: `receivedQty - allocatedQty`. */
  unallocatedQty: Schema.Number,
  unitCode: Schema.String,
  /** The PO line's price and how it applies (per MSF, per ton, per unit). */
  price: Schema.Number,
  priceBasis: Schema.String,
  /** One unit's cost at the PO price, in the PO's currency. */
  unitCost: Schema.Number,
  /** `unallocatedQty` at the PO price, in the PO's currency. */
  unallocatedValue: Schema.Number,
  /** The same in home currency, at the PO's exchange rate. */
  homeValue: Schema.Number,
  currencyCode: Schema.String,
  /**
   * The expense account its invoice line starts with: the PO line's (sundry and tooling lines),
   * else the supplier's default nominal; "" when neither has one.
   */
  nominal: Schema.String,
}) {}

/** One line of a supplier invoice: part or all of a receipt line, or a charge. */
export class PurchaseInvoiceLine extends Schema.Class<PurchaseInvoiceLine>("PurchaseInvoiceLine")({
  id: RowId,
  /** `null` for a charge with no receipt (a delivery charge). */
  grnLineId: Schema.NullOr(RowId),
  grnNo: Schema.NullOr(PositiveInt),
  receivedOn: Schema.NullOr(IsoDate),
  supplierAdviceNo: Schema.NullOr(Schema.String),
  poNo: Schema.NullOr(PositiveInt),
  poLineId: Schema.NullOr(RowId),
  lineNo: Schema.NullOr(PositiveInt),
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.NullOr(Schema.String),
  /** What the supplier invoiced. */
  value: Schema.Number,
  /** The quantity at the PO price; 0 for a charge. */
  receiptValue: Schema.Number,
  /** `value - receiptValue` on receipt lines; 0 for a charge. */
  variance: Schema.Number,
  nominal: Schema.String,
}) {}

const invoiceFields = {
  id: RowId,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's invoice number. */
  invoiceNo: Schema.String,
  internalRef: Schema.String,
  invoiceDate: IsoDate,
  dueDate: Schema.NullOr(IsoDate),
  currencyCode: Schema.String,
  notes: Schema.String,
  status: PurchaseInvoiceStatus,
  postedAt: Schema.NullOr(Schema.Date),
  postedByName: Schema.NullOr(Schema.String),
  postingRef: Schema.String,
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  /** Every line's invoiced value. */
  total: Schema.Number,
  /** Receipt lines' invoiced value less their value at the PO price. */
  variance: Schema.Number,
  /** Delivery and other charges. */
  charges: Schema.Number,
  lineCount: Schema.Int,
  /** The POs it bills, lowest first. */
  poNos: Schema.Array(PositiveInt),
};

export class PurchaseInvoiceSummary extends Schema.Class<PurchaseInvoiceSummary>(
  "PurchaseInvoiceSummary",
)(invoiceFields) {}

export class PurchaseInvoice extends Schema.Class<PurchaseInvoice>("PurchaseInvoice")({
  ...invoiceFields,
  lines: Schema.Array(PurchaseInvoiceLine),
}) {}

/**
 * What a supplier billed off the PO price: a receipt line invoiced at another value, or a charge
 * with no receipt behind it (delivery). Neither changes what stock or a job cost
 * (docs/departures.md, "Supplier price differences are a report").
 */
export class PurchaseVariance extends Schema.Class<PurchaseVariance>("PurchaseVariance")({
  /** The invoice line. */
  id: RowId,
  invoiceId: RowId,
  invoiceNo: Schema.String,
  invoiceDate: IsoDate,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  kind: Schema.Literals(["price", "charge"]),
  /** Null for a charge: a supplier can bill one for several POs. */
  poNo: Schema.NullOr(PositiveInt),
  lineNo: Schema.NullOr(PositiveInt),
  /** The job the PO line was bought for, when it was bought for one. */
  worksOrderNo: Schema.NullOr(PositiveInt),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.NullOr(Schema.String),
  /** The quantity at the PO price; 0 for a charge. */
  poValue: Schema.Number,
  invoicedValue: Schema.Number,
  /** `invoicedValue - poValue`: above 0, the supplier billed more. In the invoice's currency. */
  difference: Schema.Number,
  currencyCode: Schema.String,
  /**
   * The difference in home currency, at the PO's exchange rate (a charge at that of a PO on the
   * same invoice); null when there is no rate.
   */
  homeDifference: Schema.NullOr(Schema.Number),
}) {}

/**
 * One line of a supplier invoice with its invoice's values, for the accounting file: accounting
 * keys or imports it (what QuickBooks receives from here is still open, go-live questionnaire A5).
 */
export const PurchaseInvoiceExportRow = Schema.Struct({
  invoiceId: RowId,
  invoiceNo: Schema.String,
  status: PurchaseInvoiceStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  invoiceDate: IsoDate,
  dueDate: Schema.NullOr(IsoDate),
  postedOn: Schema.NullOr(IsoDate),
  postingRef: Schema.String,
  internalRef: Schema.String,
  /** Every amount on the row is in it. */
  currencyCode: Schema.String,
  /** C$ per one unit of `currencyCode` on the PO it bills; null in C$ and for a charge. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** 1, 2, 3 ... on the invoice: receipts by date, then charges. */
  lineNo: PositiveInt,
  /** A charge with no receipt behind it (delivery). */
  isCharge: Schema.Boolean,
  grnNo: Schema.NullOr(PositiveInt),
  receivedOn: Schema.NullOr(IsoDate),
  supplierAdviceNo: Schema.String,
  poNo: Schema.NullOr(PositiveInt),
  poLineNo: Schema.NullOr(PositiveInt),
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.String,
  /** The expense account the line is keyed to; "" when none was given. */
  nominal: Schema.String,
  /** The quantity at the PO price; 0 for a charge. */
  receiptValue: Schema.Number,
  /** What the supplier invoiced. */
  value: Schema.Number,
  /** Every line's `value`: the same on each line of the invoice. */
  invoiceTotal: Schema.Number,
  notes: Schema.String,
});
export type PurchaseInvoiceExportRow = typeof PurchaseInvoiceExportRow.Type;

/** An expense account as accounting keys it: free text, since the ledger is in QuickBooks. */
const Nominal = Schema.String.check(Schema.isMaxLength(40));

/** A receipt line to bill: all that is unmatched unless `quantity` splits it. */
export const PurchaseInvoiceReceiptInput = Schema.Struct({
  grnLineId: RowId,
  /** Part of the receipt line (OrderlineBOX split, `PCKt017s`). Default: all unmatched. */
  quantity: Schema.optionalKey(Positive),
  /** What the supplier invoiced for it. Default: the quantity at the PO price. */
  value: Schema.optionalKey(NonNegative),
  /** The expense account. Default: the PO line's, else the supplier's default nominal. */
  nominal: Schema.optionalKey(Nominal),
});

/** A charge on the invoice with no receipt behind it (OrderlineBOX `PCKt017d`). */
export const PurchaseInvoiceChargeInput = Schema.Struct({
  /** e.g. the supplier advice note and what the charge is for. */
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  value: Schema.Number,
  /** The expense account; none unless given (a `supplier_charge` code names one). */
  nominal: Schema.optionalKey(Nominal),
});

/** What the lists, their totals and the accounting file filter by. */
const listPurchaseInvoicesFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(PurchaseInvoiceStatus),
  invoicedFrom: Schema.optionalKey(IsoDate),
  invoicedTo: Schema.optionalKey(IsoDate),
  /** Due on or before this day; an invoice with no due date is left out. */
  dueBy: Schema.optionalKey(IsoDate),
  /** Invoices billing a receipt of this PO line (OrderlineBOX `PCKt008a`). */
  poLineId: Schema.optionalKey(RowId),
  poNo: Schema.optionalKey(PositiveInt),
  /** The supplier's invoice number contains this. */
  search: Schema.optionalKey(Schema.String),
};

/** What supplier invoices come to, by currency: never added across them. */
export const PurchaseInvoiceTotals = Schema.Struct({
  totals: Schema.Array(
    Schema.Struct({ currencyCode: Schema.String, count: Schema.Int, total: Schema.Number }),
  ),
  /** With `dueBy`: invoices the other filters match that have no due date, so are not counted. */
  undated: Schema.Int,
});
export type PurchaseInvoiceTotals = typeof PurchaseInvoiceTotals.Type;

/** A correction to an entered invoice; omitted fields stay as they are. */
export const UpdatePurchaseInvoicePayload = Schema.Struct({
  id: RowId,
  invoiceNo: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))),
  internalRef: Schema.optionalKey(Schema.String),
  invoiceDate: Schema.optionalKey(IsoDate),
  dueDate: Schema.optionalKey(Schema.NullOr(IsoDate)),
  notes: Schema.optionalKey(Schema.String),
  /** The expense account of these lines. */
  lines: Schema.optionalKey(Schema.Array(Schema.Struct({ id: RowId, nominal: Nominal }))),
});
export type UpdatePurchaseInvoicePayload = typeof UpdatePurchaseInvoicePayload.Type;

export class PurchaseInvoiceRpcs extends RpcGroup.make(
  Rpc.make("listUnallocatedReceipts", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      /**
       * As at this day (the accrual's date): receipts on or before it, less what was returned
       * and matched on invoices dated on or before it. Default: everything to date.
       */
      asOf: Schema.optionalKey(IsoDate),
      poNo: Schema.optionalKey(PositiveInt),
      ...Paging,
    },
    success: Schema.Array(UnallocatedReceipt),
  }),
  /** What suppliers billed off the PO price, and their extra charges, by invoice date. */
  Rpc.make("listPurchaseVariances", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      invoicedFrom: Schema.optionalKey(IsoDate),
      invoicedTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(PurchaseVariance),
  }),
  Rpc.make("allocatePurchaseInvoice", {
    payload: {
      supplierCode: AccountCode,
      invoiceNo: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
      internalRef: Schema.optionalKey(Schema.String),
      invoiceDate: IsoDate,
      /** Default for a new invoice: from the supplier's payment terms. Null = none. */
      dueDate: Schema.optionalKey(Schema.NullOr(IsoDate)),
      notes: Schema.optionalKey(Schema.String),
      receipts: Schema.Array(PurchaseInvoiceReceiptInput),
      charges: Schema.optionalKey(Schema.Array(PurchaseInvoiceChargeInput)),
      /**
       * Book lines whose invoiced value differs from their value at the PO price (OrderlineBOX
       * "PO Inv Match Tolerance", 0 at RL). Without it such an invoice is refused.
       */
      acceptVariance: Schema.optionalKey(Schema.Boolean),
    },
    /**
     * A new invoice, or more lines on the supplier's entered invoice of that number (its
     * header takes the dates and references given).
     */
    success: PurchaseInvoice,
    /**
     * InvalidState: the invoice is posted, a receipt is cancelled or has less unmatched than
     * asked. ValidationFailed: nothing to allocate, a receipt of another supplier or currency,
     * a receipt twice, or a value variance not accepted.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Correct an entered invoice's number, dates, reference, notes or expense accounts; its
   * History keeps what each was.
   */
  Rpc.make("updatePurchaseInvoice", {
    payload: UpdatePurchaseInvoicePayload,
    success: PurchaseInvoice,
    /**
     * InvalidState: it is posted. ValidationFailed: a blank number, one the supplier's other
     * invoice has, a due date before the invoice date, or a line of another invoice.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("removePurchaseInvoiceLine", {
    payload: { id: RowId },
    /** The invoice without the line; `null` when it was the last line (the invoice is gone). */
    success: Schema.NullOr(PurchaseInvoice),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listPurchaseInvoices", {
    payload: { ...listPurchaseInvoicesFilters, ...Paging },
    success: Schema.Array(PurchaseInvoiceSummary),
  }),
  /** `listPurchaseInvoices` a page at a time, with no cap. */
  Rpc.make("pagePurchaseInvoices", {
    payload: { ...listPurchaseInvoicesFilters, ...PageRequest },
    success: ListPage(PurchaseInvoiceSummary),
  }),
  /** How many invoices match and what they come to, however many pages of them there are. */
  Rpc.make("purchaseInvoiceTotals", {
    payload: listPurchaseInvoicesFilters,
    success: PurchaseInvoiceTotals,
  }),
  /**
   * The matching invoices line by line, oldest first, for accounting's CSV file; `ids` names the
   * invoices instead (a batch just marked posted).
   */
  Rpc.make("exportPurchaseInvoiceLines", {
    payload: {
      ...listPurchaseInvoicesFilters,
      ids: Schema.optionalKey(Schema.Array(RowId).check(Schema.isMinLength(1))),
    },
    success: Schema.Array(PurchaseInvoiceExportRow),
    /** More lines than one file takes: narrow the dates. */
    error: ValidationFailed,
  }),
  Rpc.make("getPurchaseInvoice", {
    payload: { id: RowId },
    success: PurchaseInvoice,
    error: NotFound,
  }),
  Rpc.make("markPurchaseInvoicesPosted", {
    payload: {
      ids: Schema.Array(RowId).check(Schema.isMinLength(1)),
      /** The reference accounting gave it, if any. */
      postingRef: Schema.String,
    },
    success: Schema.Array(PurchaseInvoiceSummary),
    /** InvalidState: one is posted already; none is marked then. */
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
