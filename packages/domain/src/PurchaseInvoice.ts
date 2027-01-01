import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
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
  Paging,
  Positive,
  PositiveInt,
  RowId,
  UndoReason,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { PostingTotals } from "./PostingTotals.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Supplier invoice matching (OrderlineBOX `PCKt017` Allocate PO Invoice with `PCKt017d`
 * delivery charges and `PCKt017s` split receipts, report `PCKp066` Unallocated Purchase
 * Receipts). A supplier's invoice is matched to the goods receipts it bills; what is
 * received and not yet matched is the goods-received-not-invoiced accrual.
 *
 * Supplier invoices are matched here, by purchasing or accounts, with the tax the supplier
 * charged; the supplier's credit notes are recorded here too (`recordSupplierCredit`), as
 * invoices whose lines and tax are below zero. Nothing is sent to an accounting system:
 * `markPurchaseInvoicesPosted` records that accounting has keyed an invoice, as
 * `markInvoicesPosted` does for sales.
 *
 * Every value here is a cost: the RPCs need `costs.view`.
 */

/** `entered` until accounting has keyed it; a `posted` one changes only once that is undone. */
export const PurchaseInvoiceStatus = Schema.Literals(["entered", "posted"]);
export type PurchaseInvoiceStatus = typeof PurchaseInvoiceStatus.Type;

/** A credit note is kept as an invoice whose lines and tax are below zero. */
export const PurchaseInvoiceType = Schema.Literals(["invoice", "credit_note"]);
export type PurchaseInvoiceType = typeof PurchaseInvoiceType.Type;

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
  /** One sheet's area, ft², on a line priced per MSF; null on every other. */
  sheetFt2: Schema.NullOr(Schema.Number),
  /** What the receiver wrote of sheets that are not what was ordered; null when they are. */
  notAsOrdered: Schema.NullOr(Schema.String),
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
  /**
   * The same in home currency, at the PO's exchange rate; null when the PO is in another currency
   * and has no rate, so what is owed is not known in home currency.
   */
  homeValue: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /**
   * The expense account its invoice line starts with: the PO line's (sundry and tooling lines),
   * else the supplier's default nominal; "" when neither has one.
   */
  nominal: Schema.String,
}) {}

/** Goods received and not invoiced as at a day: the accrual, whose totals cover every line. */
export class ReceivedNotInvoiced extends Schema.Class<ReceivedNotInvoiced>("ReceivedNotInvoiced")({
  asOf: IsoDate,
  /** The oldest receipts first, at most `RECEIVED_NOT_INVOICED_LIMIT` of them. */
  lines: Schema.Array(UnallocatedReceipt),
  /** Every line, however many `lines` holds. */
  lineCount: Schema.Int,
  /** The home value of every line that has one. */
  homeTotal: Schema.Number,
  /** Lines on a PO in another currency with no exchange rate: `homeTotal` leaves them out. */
  noRateLines: Schema.Int,
  /** Lines whose PO line has no price: they count as nothing in `homeTotal`. */
  noPriceLines: Schema.Int,
}) {}

export const RECEIVED_NOT_INVOICED_LIMIT = 5000;

/**
 * Goods of one PO line on supplier invoices and not here: `not_come` yet, or `returned` to the
 * supplier, who has not credited them yet.
 */
export const BilledNotReceivedLine = Schema.Struct({
  kind: Schema.Literals(["not_come", "returned"]),
  poNo: PositiveInt,
  poLineId: RowId,
  lineNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  unitCode: Schema.String,
  priceBasis: Schema.String,
  quantity: Schema.Number,
  /** As the supplier billed it, in the PO's currency. */
  value: Schema.Number,
  /** In home currency, at the PO's exchange rate; null when it is in another and has none. */
  homeValue: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The invoices that billed it, oldest first. */
  invoices: Schema.Array(
    Schema.Struct({ id: RowId, invoiceNo: Schema.String, invoiceDate: IsoDate }),
  ),
  /** The return the goods went back on. */
  returnId: Schema.NullOr(RowId),
  /** The follow-up asking for credit; null once settled (as at an earlier day). */
  followUpId: Schema.NullOr(RowId),
});
export type BilledNotReceivedLine = typeof BilledNotReceivedLine.Type;

/** Goods invoiced and not received as at a day: the other half of `ReceivedNotInvoiced`. */
export class BilledNotReceived extends Schema.Class<BilledNotReceived>("BilledNotReceived")({
  asOf: IsoDate,
  /** By PO, at most `RECEIVED_NOT_INVOICED_LIMIT` of them; the totals count every line. */
  lines: Schema.Array(BilledNotReceivedLine),
  lineCount: Schema.Int,
  homeTotal: Schema.Number,
  /** Lines on a PO in another currency with no exchange rate: `homeTotal` leaves them out. */
  noRateLines: Schema.Int,
}) {}

/**
 * One line of a supplier invoice: part or all of a receipt line, goods of a PO line billed before
 * they came, or a charge.
 */
export class PurchaseInvoiceLine extends Schema.Class<PurchaseInvoiceLine>("PurchaseInvoiceLine")({
  id: RowId,
  /** `null` for goods billed before they came, a charge (delivery), and on a credit note. */
  grnLineId: Schema.NullOr(RowId),
  grnNo: Schema.NullOr(PositiveInt),
  receivedOn: Schema.NullOr(IsoDate),
  supplierAdviceNo: Schema.NullOr(Schema.String),
  /** The PO received on; for a charge, the PO it is for, if it names one. */
  poNo: Schema.NullOr(PositiveInt),
  /** The job a charge is for, when it names a job and no PO. */
  worksOrderNo: Schema.NullOr(PositiveInt),
  /** The PO's own charge this line bills (`setPurchaseOrderCharges`). */
  poChargeId: Schema.NullOr(RowId),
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
  /** `value - receiptValue` on goods; 0 for a charge. */
  variance: Schema.Number,
  /**
   * On goods billed before they came, how many of them are still to come or be credited; `null`
   * on every other line.
   */
  notReceivedQty: Schema.NullOr(Schema.Number),
  nominal: Schema.String,
}) {}

/**
 * The tax a supplier charged under one tax code: "GP" for GST and PST together. Below zero on a
 * credit note.
 */
export const PurchaseInvoiceTax = Schema.Struct({
  taxCode: Schema.String,
  taxCodeName: Schema.String,
  value: Schema.Number,
});
export type PurchaseInvoiceTax = typeof PurchaseInvoiceTax.Type;

const invoiceFields = {
  id: RowId,
  type: PurchaseInvoiceType,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's invoice number. */
  invoiceNo: Schema.String,
  internalRef: Schema.String,
  /** The supplier's own date: the due date and the invoice's name in reports go by it. */
  invoiceDate: IsoDate,
  /**
   * The day the reports count it on: `invoiceDate`, or the first day of the open accounting period
   * when it came in after its own month was closed.
   */
  accountingDate: IsoDate,
  dueDate: Schema.NullOr(IsoDate),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  notes: Schema.String,
  status: PurchaseInvoiceStatus,
  postedAt: Schema.NullOr(Schema.Date),
  postedByName: Schema.NullOr(Schema.String),
  postingRef: Schema.String,
  /** The last time a posting was undone, by whom and why; null and "" when never. */
  unpostedAt: Schema.NullOr(Schema.Date),
  unpostedByName: Schema.NullOr(Schema.String),
  unpostedReason: Schema.String,
  /**
   * When accounting was given it: in a file noted as given (`markPurchaseInvoicesExported`), by
   * posting it, or corrected there since. Null when never.
   */
  exportedAt: Schema.NullOr(Schema.Date),
  /**
   * What accounting keys of it (number, dates, lines, accounts, tax) is not as it was then, so
   * QuickBooks has the old values until someone corrects them there.
   */
  changedSinceExport: Schema.Boolean,
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  /** Every line's invoiced value, before tax. */
  total: Schema.Number,
  /** The tax on it. */
  tax: Schema.Number,
  /** `total + tax`: what is owed on it, or below zero, credited. */
  payable: Schema.Number,
  /** Receipt lines' invoiced value less their value at the PO price. */
  variance: Schema.Number,
  /** Delivery and other charges. */
  charges: Schema.Number,
  lineCount: Schema.Int,
  /** The POs it bills or its charges are for, lowest first. */
  poNos: Schema.Array(PositiveInt),
};

export class PurchaseInvoiceSummary extends Schema.Class<PurchaseInvoiceSummary>(
  "PurchaseInvoiceSummary",
)(invoiceFields) {}

export class PurchaseInvoice extends Schema.Class<PurchaseInvoice>("PurchaseInvoice")({
  ...invoiceFields,
  /** The invoice a credit note corrects, if it names one. */
  creditedInvoiceId: Schema.NullOr(RowId),
  creditedInvoiceNo: Schema.NullOr(Schema.String),
  taxes: Schema.Array(PurchaseInvoiceTax),
  lines: Schema.Array(PurchaseInvoiceLine),
}) {}

/**
 * What a supplier billed off the PO price: a receipt line invoiced at another value, a charge
 * with no receipt behind it (delivery), or a credit. `goods_credit` gives back goods sent back,
 * damaged or never received (it settles a follow-up): no change of price. None changes what stock cost
 * (docs/departures.md, "Supplier price differences are a report"); a charge that names a PO or a
 * job counts on the job (`LandedCost`).
 */
export class PurchaseVariance extends Schema.Class<PurchaseVariance>("PurchaseVariance")({
  /** The invoice line. */
  id: RowId,
  invoiceId: RowId,
  invoiceNo: Schema.String,
  invoiceDate: IsoDate,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  kind: Schema.Literals(["price", "charge", "credit", "goods_credit"]),
  /** Null for a charge that names no PO: a supplier can bill one for several. */
  poNo: Schema.NullOr(PositiveInt),
  lineNo: Schema.NullOr(PositiveInt),
  /** The job the PO line was bought for, or a charge names. */
  worksOrderNo: Schema.NullOr(PositiveInt),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.NullOr(Schema.String),
  /** The quantity at the PO price; for a charge, what the PO said it would be, else 0. */
  poValue: Schema.Number,
  invoicedValue: Schema.Number,
  /** `invoicedValue - poValue`: above 0, the supplier billed more. In the invoice's currency. */
  difference: Schema.Number,
  currencyCode: Schema.String,
  /**
   * The difference in home currency, at the PO's exchange rate (a charge at the invoice's:
   * that of a PO on it, else the Bank of Canada's for its date); null when there is no rate.
   */
  homeDifference: Schema.NullOr(Schema.Number),
}) {}

/**
 * One line of a supplier invoice with its invoice's values, for the accounting file: accounting
 * keys or imports it. A credit note's money is below zero, so the file adds up.
 */
export const PurchaseInvoiceExportRow = Schema.Struct({
  invoiceId: RowId,
  invoiceNo: Schema.String,
  type: PurchaseInvoiceType,
  status: PurchaseInvoiceStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  invoiceDate: IsoDate,
  /** The day it counts on: later than `invoiceDate` when that is in a closed accounting period. */
  accountingDate: IsoDate,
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
  /** The job a charge names. */
  jobNo: Schema.NullOr(PositiveInt),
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
  /** The invoice's tax codes ("G, P"), its tax and its total with tax, also on each line. */
  taxCodes: Schema.String,
  invoiceTax: Schema.Number,
  invoicePayable: Schema.Number,
  notes: Schema.String,
});
export type PurchaseInvoiceExportRow = typeof PurchaseInvoiceExportRow.Type;

/** An expense account as accounting keys it: free text, since the ledger is in QuickBooks. */
const Nominal = Schema.String.check(Schema.isMaxLength(40));

/** A receipt line to bill: all that is unmatched unless `quantity` splits it. */
export const PurchaseInvoiceReceiptInput = Schema.Struct({
  grnLineId: RowId,
  /** Part of the receipt line (OrderlineBOX split, `PCKt017s`). Default: all unmatched. */
  quantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
  /** What the supplier invoiced for it. Default: the quantity at the PO price. */
  value: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  /** The expense account. Default: the PO line's, else the supplier's default nominal. */
  nominal: Schema.optionalKey(Nominal),
});

/** Goods of a PO line the supplier billed before any came: kept as billed and not received. */
export const PurchaseInvoiceOrderLineInput = Schema.Struct({
  poLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /** What the supplier invoiced for it. Default: the quantity at the PO price. */
  value: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  nominal: Schema.optionalKey(Nominal),
});

/** What a charge or a credit is for: a PO, or one job, not both. Its job takes the cost. */
const chargeFor = {
  poNo: Schema.optionalKey(PositiveInt),
  worksOrderNo: Schema.optionalKey(PositiveInt),
};

/** A charge on the invoice with no receipt behind it (OrderlineBOX `PCKt017d`). */
export const PurchaseInvoiceChargeInput = Schema.Struct({
  /** e.g. the supplier advice note and what the charge is for. */
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  value: Schema.Number.check(within("amount")),
  /** The expense account; none unless given (a `supplier_charge` code names one). */
  nominal: Schema.optionalKey(Nominal),
  ...chargeFor,
  /** Bills this charge of a PO of the supplier's; the charge is then for that PO. */
  poChargeId: Schema.optionalKey(RowId),
});

/**
 * The tax on the document as the supplier printed it, one amount for each tax code. Replaces
 * what was recorded. On a credit note, the tax credited, above 0.
 */
const PurchaseInvoiceTaxInput = Schema.Struct({
  taxCode: Code,
  value: NonNegative.check(atMost("amount")),
});
const Taxes = Schema.optionalKey(Schema.Array(PurchaseInvoiceTaxInput));

/** One thing a supplier credits: goods sent back or damaged, or money off. */
export const SupplierCreditLineInput = Schema.Struct({
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  /** What is credited, before tax: above 0. */
  value: Positive.check(atMost("amount")),
  nominal: Schema.optionalKey(Nominal),
  ...chargeFor,
  /**
   * The follow-up asking the supplier for this credit (a return, damaged or over-delivered
   * goods): recording it clears the follow-up.
   */
  followUpId: Schema.optionalKey(RowId),
});

/** A charge on a PO that no supplier invoice bills yet. */
export const UnbilledPurchaseCharge = Schema.Struct({
  id: RowId,
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  description: Schema.String,
  value: Schema.Number,
  nominal: Schema.String,
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** In home currency, at the PO's exchange rate; null when it is in another and has none. */
  homeValue: Schema.NullOr(Schema.Number),
  /** Some of the PO has come in, so the charge is owed; false while nothing has. */
  received: Schema.Boolean,
});
export type UnbilledPurchaseCharge = typeof UnbilledPurchaseCharge.Type;

/**
 * What a PO's goods cost to land, in home currency: the goods received, and the charges on the PO
 * and on any supplier's invoices that name it (freight, duty, a broker's fee).
 */
export const LandedCost = Schema.Struct({
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** The jobs its lines buy for, which share the charges by value. */
  jobNos: Schema.Array(PositiveInt),
  /** Goods received at the PO price; null when the PO has no exchange rate. */
  goods: Schema.NullOr(Schema.Number),
  /**
   * What suppliers billed for those goods over (above 0) or under the PO price, at the PO's exchange
   * rate; null when it has none. Goods not billed yet are taken to cost the PO price.
   */
  priceDifference: Schema.NullOr(Schema.Number),
  /** Charges on the PO no supplier invoice bills yet; null when the PO has no exchange rate. */
  expected: Schema.NullOr(Schema.Number),
  /** Charges billed, less credits, before tax. */
  billed: Schema.Number,
  /** Who billed what: "ZZBROKER 1001: Duty". */
  charges: Schema.Array(
    Schema.Struct({
      description: Schema.String,
      /** Null for one still expected. */
      invoiceId: Schema.NullOr(RowId),
      invoiceNo: Schema.NullOr(Schema.String),
      supplierCode: Schema.String,
      /** Null when its invoice or the PO has no exchange rate: it is in no figure. */
      value: Schema.NullOr(Schema.Number),
    }),
  ),
  /** `goods + priceDifference + expected + billed`; null when any of it has no exchange rate (`noRate`). */
  landed: Schema.NullOr(Schema.Number),
  /**
   * The PO, or an invoice with a charge on it, is in another currency and has no exchange rate,
   * so what the goods landed at is not known in home currency.
   */
  noRate: Schema.Boolean,
});
export type LandedCost = typeof LandedCost.Type;

/** What the lists, their totals and the accounting file filter by. */
const listPurchaseInvoicesFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  type: Schema.optionalKey(PurchaseInvoiceType),
  status: Schema.optionalKey(PurchaseInvoiceStatus),
  invoicedFrom: Schema.optionalKey(IsoDate),
  invoicedTo: Schema.optionalKey(IsoDate),
  /** Due on or before this day; an invoice with no due date is left out. */
  dueBy: Schema.optionalKey(IsoDate),
  /** Invoices billing goods of this PO line (OrderlineBOX `PCKt008a`). */
  poLineId: Schema.optionalKey(RowId),
  poNo: Schema.optionalKey(PositiveInt),
  /** The supplier's invoice number contains this. */
  search: Schema.optionalKey(Schema.String),
  /** Only those changed since accounting was given them (true), or only the others (false). */
  changedSinceExport: Schema.optionalKey(Schema.Boolean),
};

/** What supplier invoices come to with tax, less credit notes, by currency: never added across. */
export const PurchaseInvoiceTotals = Schema.Struct({
  totals: Schema.Array(
    Schema.Struct({
      currencyCode: Schema.String,
      count: Schema.Int,
      total: Schema.Number,
      /** `total` in home currency, each at its own rate; null when one of them has none. */
      homeTotal: Schema.NullOr(Schema.Number),
    }),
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
  taxes: Taxes,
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
  /**
   * The goods-received-not-invoiced accrual (`PCKp066`) as at the end of a day, default today:
   * `listUnallocatedReceipts` with the totals of every line.
   */
  Rpc.make("receivedNotInvoiced", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      asOf: Schema.optionalKey(IsoDate),
    },
    success: ReceivedNotInvoiced,
  }),
  /**
   * Goods billed and not received as at the end of a day, default today: not come yet, or sent
   * back and not credited yet.
   */
  Rpc.make("billedNotReceived", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      asOf: Schema.optionalKey(IsoDate),
    },
    success: BilledNotReceived,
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
      /** Goods billed before any of them came. */
      orderLines: Schema.optionalKey(Schema.Array(PurchaseInvoiceOrderLineInput)),
      taxes: Taxes,
      /**
       * Book lines whose invoiced value differs from their value at the PO price (OrderlineBOX
       * "PO Inv Match Tolerance", 0 at RL). Without it such an invoice is refused.
       */
      acceptVariance: Schema.optionalKey(Schema.Boolean),
      /**
       * A receipt given with a greater `quantity` than came: what is above it is kept as billed
       * and not received, with a follow-up asking for a credit until it comes. Without it such an
       * invoice is refused.
       */
      acceptNotReceived: Schema.optionalKey(Schema.Boolean),
    },
    /**
     * A new invoice, or more lines on the supplier's entered invoice of that number (its
     * header takes the dates and references given).
     */
    success: PurchaseInvoice,
    /**
     * InvalidState: the invoice is posted, is a credit note or counts in a closed period, a
     * receipt or PO line is cancelled, a receipt has less unmatched than asked and
     * `acceptNotReceived` is not set, or a PO charge is billed already.
     * ValidationFailed: nothing to allocate, a receipt or PO charge of another supplier or
     * currency, a receipt twice, a charge naming a PO and a job, or a value variance not
     * accepted.
     */
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  /**
   * Record a supplier's credit note (OrderlineBOX has none): what it credits, line by line, and
   * its tax. It is kept as an invoice below zero, so every total takes it off.
   */
  Rpc.make("recordSupplierCredit", {
    payload: {
      supplierCode: AccountCode,
      creditNo: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
      creditDate: IsoDate,
      internalRef: Schema.optionalKey(Schema.String),
      notes: Schema.optionalKey(Schema.String),
      /** The supplier's invoice it corrects. */
      creditedInvoiceId: Schema.optionalKey(RowId),
      lines: Schema.Array(SupplierCreditLineInput).check(Schema.isMinLength(1)),
      taxes: Taxes,
    },
    success: PurchaseInvoice,
    /**
     * InvalidState: a follow-up is cleared already.
     * ValidationFailed: a number the supplier has used, an invoice or follow-up of another
     * supplier, or a follow-up that asks for no credit.
     */
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  /** Charges on purchase orders that no supplier invoice bills yet, by supplier and PO. */
  Rpc.make("listUnbilledPurchaseCharges", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      poNo: Schema.optionalKey(PositiveInt),
      /** As at this day: received by it and not billed on an invoice dated by it. */
      asOf: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(UnbilledPurchaseCharge),
  }),
  /** Purchase orders with a charge on them, newest first, and what their goods cost to land. */
  Rpc.make("listLandedCosts", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      poNo: Schema.optionalKey(PositiveInt),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(LandedCost),
  }),
  /**
   * Correct an entered invoice's number, dates, reference, notes, tax or expense accounts; its
   * History keeps what each was.
   */
  Rpc.make("updatePurchaseInvoice", {
    payload: UpdatePurchaseInvoicePayload,
    success: PurchaseInvoice,
    /**
     * InvalidState: it is posted, or counts in a closed period and its tax would change.
     * ValidationFailed: a blank number, one the supplier's other invoice has, a due date before
     * the invoice date, or a line of another invoice.
     */
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  Rpc.make("removePurchaseInvoiceLine", {
    payload: { id: RowId },
    /** The invoice without the line; `null` when it was the last line (the invoice is gone). */
    success: Schema.NullOr(PurchaseInvoice),
    /** InvalidState: it is posted, or a credit note gives back the goods the line billed ahead. */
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
  /** Control totals for the invoices `exportPurchaseInvoiceLines` would give. */
  Rpc.make("getSupplierPostingTotals", {
    payload: listPurchaseInvoicesFilters,
    success: PostingTotals,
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
  /**
   * Record that accounting is given these, in a file about to be downloaded, as
   * `markInvoicesExported` does for customers' invoices. A change after it sets
   * `changedSinceExport`, which a later file leaves set: only `corrected` clears it, once someone
   * has changed these in QuickBooks too.
   */
  Rpc.make("markPurchaseInvoicesExported", {
    payload: {
      ids: Schema.Array(RowId).check(Schema.isMinLength(1)),
      corrected: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(PurchaseInvoiceSummary),
    error: NotFound,
  }),
  /** Undo it: the invoices wait for posting again and can change. The reason is kept. */
  Rpc.make("undoPurchaseInvoicesPosted", {
    payload: { ids: Schema.Array(RowId).check(Schema.isMinLength(1)), reason: UndoReason },
    success: Schema.Array(PurchaseInvoiceSummary),
    /** InvalidState: one is not posted; none is undone then. */
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
