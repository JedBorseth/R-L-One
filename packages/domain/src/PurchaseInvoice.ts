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
  ValidationFailed,
  within,
} from "./Common.ts";
import { PostingTotals } from "./PostingTotals.ts";
import { SaveRefusals } from "./Surprising.ts";

/**
 * Supplier invoice matching (OrderlineBOX `PCKt017` with `PCKt017d` delivery charges and `PCKt017s`
 * split receipts, report `PCKp066`). An invoice is matched to the goods receipts it bills; what is
 * received and not yet matched is the goods-received-not-invoiced accrual. Nothing is sent to an
 * accounting system: `markPurchaseInvoicesPosted` records that accounting has keyed an invoice.
 * Every value here is a cost: the RPCs need `costs.view`.
 */

/** A `posted` one (accounting has keyed it) changes only once that is undone. */
export const PurchaseInvoiceStatus = Schema.Literals(["entered", "posted"]);
export type PurchaseInvoiceStatus = typeof PurchaseInvoiceStatus.Type;

/** A credit note is kept as an invoice whose lines and tax are below zero. */
export const PurchaseInvoiceType = Schema.Literals(["invoice", "credit_note"]);
export type PurchaseInvoiceType = typeof PurchaseInvoiceType.Type;

/** How far the invoiced value may differ from the received value without a confirmation. */
export const PURCHASE_INVOICE_TOLERANCE = 0.005;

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
  /** Ft², on a line priced per MSF; null on every other. */
  sheetFt2: Schema.NullOr(Schema.Number),
  /** What the receiver wrote of sheets not as ordered; null when they are. */
  notAsOrdered: Schema.NullOr(Schema.String),
  /** Less what was returned out of stock. */
  receivedQty: Schema.Number,
  allocatedQty: Schema.Number,
  /** `receivedQty - allocatedQty`. */
  unallocatedQty: Schema.Number,
  unitCode: Schema.String,
  /** Applies as `priceBasis` says (per MSF, per ton, per unit). */
  price: Schema.Number,
  priceBasis: Schema.String,
  /** At the PO price, in the PO's currency. */
  unitCost: Schema.Number,
  /** At the PO price, in the PO's currency. */
  unallocatedValue: Schema.Number,
  /** At the PO's exchange rate; null when the PO is in another currency and has no rate. */
  homeValue: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /**
   * The PO line's expense account (sundry and tooling lines), else the supplier's default nominal;
   * "" when neither has one.
   */
  nominal: Schema.String,
}) {}

/** As at a day: the accrual. */
export class ReceivedNotInvoiced extends Schema.Class<ReceivedNotInvoiced>("ReceivedNotInvoiced")({
  asOf: IsoDate,
  /** Oldest receipts first, at most `RECEIVED_NOT_INVOICED_LIMIT`; the totals cover every line. */
  lines: Schema.Array(UnallocatedReceipt),
  lineCount: Schema.Int,
  /** Of every line that has a home value. */
  homeTotal: Schema.Number,
  /** In another currency with no exchange rate: `homeTotal` leaves them out. */
  noRateLines: Schema.Int,
  /** Their PO line has no price: they count as nothing in `homeTotal`. */
  noPriceLines: Schema.Int,
}) {}

export const RECEIVED_NOT_INVOICED_LIMIT = 5000;

/**
 * On supplier invoices and not here: `not_come` yet, or `returned` to the supplier, who has not
 * credited them yet.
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
  /** At the PO's exchange rate; null when it is in another currency and has none. */
  homeValue: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Oldest first. */
  invoices: Schema.Array(
    Schema.Struct({ id: RowId, invoiceNo: Schema.String, invoiceDate: IsoDate }),
  ),
  /** The goods went back on it. */
  returnId: Schema.NullOr(RowId),
  /** The follow-up asking for credit; null once settled (as at an earlier day). */
  followUpId: Schema.NullOr(RowId),
});
export type BilledNotReceivedLine = typeof BilledNotReceivedLine.Type;

/** The other half of `ReceivedNotInvoiced`. */
export class BilledNotReceived extends Schema.Class<BilledNotReceived>("BilledNotReceived")({
  asOf: IsoDate,
  /** By PO, at most `RECEIVED_NOT_INVOICED_LIMIT`; the totals count every line. */
  lines: Schema.Array(BilledNotReceivedLine),
  lineCount: Schema.Int,
  homeTotal: Schema.Number,
  /** In another currency with no exchange rate: `homeTotal` leaves them out. */
  noRateLines: Schema.Int,
}) {}

/** Part or all of a receipt line, goods of a PO line billed before they came, or a charge. */
export class PurchaseInvoiceLine extends Schema.Class<PurchaseInvoiceLine>("PurchaseInvoiceLine")({
  id: RowId,
  /** `null` for goods billed before they came, a charge (delivery), and on a credit note. */
  grnLineId: Schema.NullOr(RowId),
  grnNo: Schema.NullOr(PositiveInt),
  receivedOn: Schema.NullOr(IsoDate),
  supplierAdviceNo: Schema.NullOr(Schema.String),
  /** For a charge, the PO it is for, if it names one. */
  poNo: Schema.NullOr(PositiveInt),
  /** The job a charge names, when it names no PO. */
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
  /** At the PO price; 0 for a charge. */
  receiptValue: Schema.Number,
  /** `value - receiptValue` on goods; 0 for a charge. */
  variance: Schema.Number,
  /**
   * Of goods billed before they came, how many are still to come or be credited; `null` on every
   * other line.
   */
  notReceivedQty: Schema.NullOr(Schema.Number),
  nominal: Schema.String,
}) {}

/** One tax code's: "GP" for GST and PST together. Below zero on a credit note. */
export const PurchaseInvoiceTax = Schema.Struct({
  taxCode: Schema.String,
  taxCodeName: Schema.String,
  value: Schema.Number,
});

const invoiceFields = {
  id: RowId,
  type: PurchaseInvoiceType,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's own. */
  invoiceNo: Schema.String,
  internalRef: Schema.String,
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
  /** The last time a posting was undone; null and "" when never. */
  unpostedAt: Schema.NullOr(Schema.Date),
  unpostedByName: Schema.NullOr(Schema.String),
  unpostedReason: Schema.String,
  /**
   * When accounting was given it: in a file (`markPurchaseInvoicesExported`), by posting it, or
   * corrected there since.
   */
  exportedAt: Schema.NullOr(Schema.Date),
  /**
   * What accounting keys of it is not as it was then, so QuickBooks has the old values until
   * someone corrects them there.
   */
  changedSinceExport: Schema.Boolean,
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  /** Before tax. */
  total: Schema.Number,
  tax: Schema.Number,
  /** `total + tax`: owed, or below zero, credited. */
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
  creditedInvoiceId: Schema.NullOr(RowId),
  creditedInvoiceNo: Schema.NullOr(Schema.String),
  taxes: Schema.Array(PurchaseInvoiceTax),
  lines: Schema.Array(PurchaseInvoiceLine),
}) {}

/**
 * `goods_credit` gives back goods sent back, damaged or never received (it settles a follow-up): no
 * change of price. None changes what stock cost (docs/departures.md, "Supplier price differences
 * are a report"); a charge that names a PO or a job counts on the job (`LandedCost`).
 */
export class PurchaseVariance extends Schema.Class<PurchaseVariance>("PurchaseVariance")({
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
  worksOrderNo: Schema.NullOr(PositiveInt),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.NullOr(Schema.String),
  /** At the PO price; for a charge, what the PO said it would be, else 0. */
  poValue: Schema.Number,
  invoicedValue: Schema.Number,
  /** `invoicedValue - poValue`: above 0, the supplier billed more. In the invoice's currency. */
  difference: Schema.Number,
  currencyCode: Schema.String,
  /**
   * At the PO's exchange rate (a charge at the invoice's: that of a PO on it, else the Bank of
   * Canada's for its date); null when there is no rate.
   */
  homeDifference: Schema.NullOr(Schema.Number),
}) {}

/**
 * One line, with its invoice's values, in accounting's file. A credit note's money is below zero,
 * so the file adds up.
 */
export const PurchaseInvoiceExportRow = Schema.Struct({
  invoiceId: RowId,
  invoiceNo: Schema.String,
  type: PurchaseInvoiceType,
  status: PurchaseInvoiceStatus,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  invoiceDate: IsoDate,
  /** Later than `invoiceDate` when that is in a closed accounting period. */
  accountingDate: IsoDate,
  dueDate: Schema.NullOr(IsoDate),
  postedOn: Schema.NullOr(IsoDate),
  postingRef: Schema.String,
  internalRef: Schema.String,
  /** Of every amount on the row. */
  currencyCode: Schema.String,
  /** C$ per one unit of `currencyCode`; null in C$ and for a charge. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Receipts by date, then charges. */
  lineNo: PositiveInt,
  isCharge: Schema.Boolean,
  grnNo: Schema.NullOr(PositiveInt),
  receivedOn: Schema.NullOr(IsoDate),
  supplierAdviceNo: Schema.String,
  poNo: Schema.NullOr(PositiveInt),
  poLineNo: Schema.NullOr(PositiveInt),
  jobNo: Schema.NullOr(PositiveInt),
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.String,
  /** The expense account; "" when none was given. */
  nominal: Schema.String,
  /** At the PO price; 0 for a charge. */
  receiptValue: Schema.Number,
  value: Schema.Number,
  /** Of the invoice: the same on each of its lines. */
  invoiceTotal: Schema.Number,
  /** The invoice's too: its codes ("G, P"), tax and total with tax. */
  taxCodes: Schema.String,
  invoiceTax: Schema.Number,
  invoicePayable: Schema.Number,
  notes: Schema.String,
});
export type PurchaseInvoiceExportRow = typeof PurchaseInvoiceExportRow.Type;

/** An expense account as accounting keys it: free text, since the ledger is in QuickBooks. */
const Nominal = Schema.String.check(Schema.isMaxLength(40));

/** A receipt line to bill. */
export const PurchaseInvoiceReceiptInput = Schema.Struct({
  grnLineId: RowId,
  /** Splits the receipt line (`PCKt017s`). Default: all unmatched. */
  quantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
  /** Default: the quantity at the PO price. */
  value: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  /** The expense account. Default: the PO line's, else the supplier's default nominal. */
  nominal: Schema.optionalKey(Nominal),
});

/** Goods billed before any came: kept as billed and not received. */
export const PurchaseInvoiceOrderLineInput = Schema.Struct({
  poLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /** Default: the quantity at the PO price. */
  value: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  nominal: Schema.optionalKey(Nominal),
});

/** A PO, or one job, not both. Its job takes the cost. */
const chargeFor = {
  poNo: Schema.optionalKey(PositiveInt),
  worksOrderNo: Schema.optionalKey(PositiveInt),
};

/** No receipt behind it (`PCKt017d`). */
export const PurchaseInvoiceChargeInput = Schema.Struct({
  /** e.g. the supplier advice note and what the charge is for. */
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  value: Schema.Number.check(within("amount")),
  /** None unless given (a `supplier_charge` code names one). */
  nominal: Schema.optionalKey(Nominal),
  ...chargeFor,
  /** The charge is then for that PO. */
  poChargeId: Schema.optionalKey(RowId),
});

/**
 * One amount per tax code, as the supplier printed it. Replaces what was recorded. On a credit
 * note, above 0.
 */
const PurchaseInvoiceTaxInput = Schema.Struct({
  taxCode: Code,
  value: NonNegative.check(atMost("amount")),
});
const Taxes = Schema.optionalKey(Schema.Array(PurchaseInvoiceTaxInput));

/** Goods sent back or damaged, or money off. */
export const SupplierCreditLineInput = Schema.Struct({
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  /** Before tax: above 0. */
  value: Positive.check(atMost("amount")),
  nominal: Schema.optionalKey(Nominal),
  ...chargeFor,
  /** The follow-up asking for this credit: recording it clears the follow-up. */
  followUpId: Schema.optionalKey(RowId),
});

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
  homeValue: Schema.NullOr(Schema.Number),
  /** False while nothing of the PO has come in: the charge is not owed yet. */
  received: Schema.Boolean,
});
export type UnbilledPurchaseCharge = typeof UnbilledPurchaseCharge.Type;

/**
 * In home currency: the goods received, and the charges on the PO and on any supplier's invoices
 * that name it (freight, duty, a broker's fee).
 */
export const LandedCost = Schema.Struct({
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** They share the charges by value. */
  jobNos: Schema.Array(PositiveInt),
  /** At the PO price; null when the PO has no exchange rate. */
  goods: Schema.NullOr(Schema.Number),
  /**
   * What suppliers billed for those goods over (above 0) or under the PO price; null when the PO
   * has no exchange rate. Goods not billed yet are taken to cost the PO price.
   */
  priceDifference: Schema.NullOr(Schema.Number),
  /** Charges no supplier invoice bills yet; null when the PO has no exchange rate. */
  expected: Schema.NullOr(Schema.Number),
  /** Less credits, before tax. */
  billed: Schema.Number,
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
  /** `goods + priceDifference + expected + billed`; null when `noRate`. */
  landed: Schema.NullOr(Schema.Number),
  /** The PO, or an invoice with a charge on it, is in another currency with no exchange rate. */
  noRate: Schema.Boolean,
});
export type LandedCost = typeof LandedCost.Type;

const listPurchaseInvoicesFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  type: Schema.optionalKey(PurchaseInvoiceType),
  status: Schema.optionalKey(PurchaseInvoiceStatus),
  invoicedFrom: Schema.optionalKey(IsoDate),
  invoicedTo: Schema.optionalKey(IsoDate),
  /** An invoice with no due date is left out. */
  dueBy: Schema.optionalKey(IsoDate),
  /** Invoices billing goods of it (`PCKt008a`). */
  poLineId: Schema.optionalKey(RowId),
  poNo: Schema.optionalKey(PositiveInt),
  /** Contained in the supplier's invoice number. */
  search: Schema.optionalKey(Schema.String),
  /** True: changed since accounting was given them; false: the others. */
  changedSinceExport: Schema.optionalKey(Schema.Boolean),
};

/** With tax, less credit notes, by currency: never added across. */
export const PurchaseInvoiceTotals = Schema.Struct({
  totals: Schema.Array(
    Schema.Struct({
      currencyCode: Schema.String,
      count: Schema.Int,
      total: Schema.Number,
      /** Each at its own rate; null when one of them has none. */
      homeTotal: Schema.NullOr(Schema.Number),
    }),
  ),
  /** With `dueBy`: matching invoices with no due date, so not counted. */
  undated: Schema.Int,
});

/** Omitted fields stay as they are. */
export const UpdatePurchaseInvoicePayload = Schema.Struct({
  id: RowId,
  invoiceNo: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))),
  internalRef: Schema.optionalKey(Schema.String),
  invoiceDate: Schema.optionalKey(IsoDate),
  dueDate: Schema.optionalKey(Schema.NullOr(IsoDate)),
  notes: Schema.optionalKey(Schema.String),
  lines: Schema.optionalKey(Schema.Array(Schema.Struct({ id: RowId, nominal: Nominal }))),
  taxes: Taxes,
});
export type UpdatePurchaseInvoicePayload = typeof UpdatePurchaseInvoicePayload.Type;

export class PurchaseInvoiceRpcs extends RpcGroup.make(
  Rpc.make("listUnallocatedReceipts", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      /**
       * Receipts on or before it, less what was returned and matched by then. Default: everything
       * to date.
       */
      asOf: Schema.optionalKey(IsoDate),
      poNo: Schema.optionalKey(PositiveInt),
      ...Paging,
    },
    success: Schema.Array(UnallocatedReceipt),
  }),
  /** The accrual (`PCKp066`) at the end of a day, default today. */
  Rpc.make("receivedNotInvoiced", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      asOf: Schema.optionalKey(IsoDate),
    },
    success: ReceivedNotInvoiced,
  }),
  /** At the end of a day, default today. */
  Rpc.make("billedNotReceived", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      asOf: Schema.optionalKey(IsoDate),
    },
    success: BilledNotReceived,
  }),
  /** By invoice date. */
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
       * Without it, lines off their value at the PO price are refused (OrderlineBOX "PO Inv Match
       * Tolerance", 0 at RL).
       */
      acceptVariance: Schema.optionalKey(Schema.Boolean),
      /**
       * Without it, a `quantity` above what came is refused. With it, the excess is kept as billed
       * and not received, with a follow-up asking for a credit until it comes.
       */
      acceptNotReceived: Schema.optionalKey(Schema.Boolean),
    },
    /**
     * More lines go on the supplier's entered invoice of that number, whose header takes the dates
     * and references given.
     */
    success: PurchaseInvoice,
    /**
     * InvalidState: the invoice is posted, is a credit note or counts in a closed period, a receipt
     * or PO line is cancelled, more asked than is unmatched without `acceptNotReceived`, or a PO
     * charge is billed already. ValidationFailed: nothing to allocate, another supplier's or
     * currency's receipt or PO charge, a receipt twice, a charge naming a PO and a job, or a value
     * variance not accepted.
     */
    error: SaveRefusals,
  }),
  /** OrderlineBOX has none. Kept as an invoice below zero, so every total takes it off. */
  Rpc.make("recordSupplierCredit", {
    payload: {
      supplierCode: AccountCode,
      creditNo: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
      creditDate: IsoDate,
      internalRef: Schema.optionalKey(Schema.String),
      notes: Schema.optionalKey(Schema.String),
      /** The invoice it corrects. */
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
    error: SaveRefusals,
  }),
  Rpc.make("listUnbilledPurchaseCharges", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      poNo: Schema.optionalKey(PositiveInt),
      /** Received by it and not billed on an invoice dated by it. */
      asOf: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(UnbilledPurchaseCharge),
  }),
  /** POs with a charge on them, newest first. */
  Rpc.make("listLandedCosts", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      poNo: Schema.optionalKey(PositiveInt),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(LandedCost),
  }),
  /** Its History keeps what each was. */
  Rpc.make("updatePurchaseInvoice", {
    payload: UpdatePurchaseInvoicePayload,
    success: PurchaseInvoice,
    /**
     * InvalidState: it is posted, or counts in a closed period and its tax would change.
     * ValidationFailed: a blank number, one the supplier's other invoice has, a due date before
     * the invoice date, or a line of another invoice.
     */
    error: SaveRefusals,
  }),
  Rpc.make("removePurchaseInvoiceLine", {
    payload: { id: RowId },
    /** `null` when it was the last line (the invoice is gone). */
    success: Schema.NullOr(PurchaseInvoice),
    /** InvalidState: it is posted, or a credit note gives back the goods the line billed ahead. */
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listPurchaseInvoices", {
    payload: { ...listPurchaseInvoicesFilters, ...Paging },
    success: Schema.Array(PurchaseInvoiceSummary),
  }),
  Rpc.make("pagePurchaseInvoices", {
    payload: { ...listPurchaseInvoicesFilters, ...PageRequest },
    success: ListPage(PurchaseInvoiceSummary),
  }),
  /** Every match counted, not only a page. */
  Rpc.make("purchaseInvoiceTotals", {
    payload: listPurchaseInvoicesFilters,
    success: PurchaseInvoiceTotals,
  }),
  /**
   * Oldest first, for accounting's CSV file; `ids` names the invoices instead (a batch just marked
   * posted).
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
  /** For what `exportPurchaseInvoiceLines` would give. */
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
   * As `markInvoicesExported` for customers' invoices. A change after it sets `changedSinceExport`,
   * which a later file leaves set: only `corrected` clears it, once someone has changed these in
   * QuickBooks too.
   */
  Rpc.make("markPurchaseInvoicesExported", {
    payload: {
      ids: Schema.Array(RowId).check(Schema.isMinLength(1)),
      corrected: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(PurchaseInvoiceSummary),
    error: NotFound,
  }),
  /** They wait for posting again and can change. The reason is kept. */
  Rpc.make("undoPurchaseInvoicesPosted", {
    payload: { ids: Schema.Array(RowId).check(Schema.isMinLength(1)), reason: UndoReason },
    success: Schema.Array(PurchaseInvoiceSummary),
    /** InvalidState: one is not posted; none is undone then. */
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
