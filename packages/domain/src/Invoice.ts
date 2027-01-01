import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  InsufficientStock,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  PageRequest,
  Paging,
  Positive,
  PrintedAddress,
  RowId,
  UndoReason,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { DeliveryOutcome, FreightTerms, NotDeliveredYet, ShortLine } from "./Delivery.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PriceHold, PriceHoldReason } from "./PriceHold.ts";
import { PieceMeasures } from "./PriceUnit.ts";
import { inDifferentProvinces, taxProblems } from "./Province.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Sales invoices and credit notes. A despatch raises an invoice (500000+, not the
 * BOL's number); manual invoices (700000+) and credit notes (900000+) have their own series.
 * Lifecycle: pending (raised, not yet sent) -> issued (sent; amended only with a reason,
 * `amendIssuedInvoice`) -> posted (handed to accounting; corrections only by credit note, unless
 * the posting itself is undone, `undoInvoicesPosted`); void
 * cancels a pending one, or a credit note not posted yet (docs/departures.md).
 */

/** Invoice, manual invoice or credit note number. Unique across the three series. */
export const InvoiceNo = RowId;

export const InvoiceType = Schema.Literals(["invoice", "manual_invoice", "credit_note"]);
export type InvoiceType = typeof InvoiceType.Type;

export const InvoiceStatus = Schema.Literals(["pending", "issued", "posted", "void"]);
export type InvoiceStatus = typeof InvoiceStatus.Type;

/** Stock a manual invoice line issued from a pallet, or a credit note line put back on one. */
export const InvoiceLinePallet = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
});
export type InvoiceLinePallet = typeof InvoiceLinePallet.Type;

/** Pallets of one size: `pallets` pallets of `quantity` each (`PalletGroup` on the BOL). */
const InvoicePalletGroup = Schema.Struct({ pallets: Schema.Int, quantity: Schema.Number });

/**
 * One line of an invoice or credit note. Money on credit notes is positive; the type gives
 * the sign. Price, goods and tax are null for staff without `prices.view`; the cost without
 * `costs.view`.
 */
export const InvoiceLine = Schema.Struct({
  id: RowId,
  lineNo: RowId,
  salesOrderLineId: Schema.NullOr(RowId),
  despatchLineId: Schema.NullOr(RowId),
  /** Credit notes: the invoice line this line credits. */
  creditedLineId: Schema.NullOr(RowId),
  /** A deposit taken off (less than nothing): the deposit's invoice. Never credited or changed. */
  depositInvoiceNo: Schema.NullOr(RowId),
  /** Order charges: the charge this line bills. */
  salesOrderChargeId: Schema.NullOr(RowId),
  /**
   * Manual invoices: the line bills its order line ahead of despatch, so the despatch that
   * ships the goods does not bill them again (docs/departures.md).
   */
  billsAhead: Schema.Boolean,
  /** The sales order the line bills (its order line's or charge's); null on manual lines. */
  orderNo: Schema.NullOr(RowId),
  /**
   * The customer's PO for this line: its order line's, else its order's. One despatch of
   * several orders bills each line with its own; "" when there is none.
   */
  customerPo: Schema.String,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  /** The item (spec) and version the part is made to; null for a part with no spec. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  /**
   * What the customer calls the item (BOX32): its part's spec customer ref, printed as
   * "Your ref". "" when not set or not a made item.
   */
  customerRef: Schema.String,
  /**
   * The order line's delivery reference (the customer's release number) when it was invoiced;
   * "" when none. A call-off's own reference is in the description.
   */
  deliveryRef: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  /**
   * How many the line was raised for: of a BOL's goods, what shipped. A pending invoice can bill
   * fewer when they did not all arrive or some came back, and go back up to this, no further.
   */
  raisedQuantity: Schema.Number,
  /**
   * Of a BOL's goods, how many are left to bill once the customer returns on them are taken off;
   * null when none came back, or they were credited or settled another way.
   */
  keptQuantity: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  goodsValue: Schema.NullOr(Schema.Number),
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
  taxValue: Schema.NullOr(Schema.Number),
  costPrice: Schema.NullOr(Schema.Number),
  isCharge: Schema.Boolean,
  /**
   * The income account (an `income_account` code) the line is charged to, for accounting to
   * key it into QuickBooks; null on lines raised before there were accounts. Never printed
   * on the customer's invoice.
   */
  incomeAccount: Schema.NullOr(Schema.String),
  /** The account's description; "" when there is none. */
  incomeAccountName: Schema.String,
  /**
   * A blank gap printed above the line, to set it apart (a new invoice puts one before its
   * first charge when goods come first). Layout only: values and the export ignore it.
   */
  spaceBefore: Schema.Boolean,
  /** Put on the invoice by hand (`addLines`): it can be taken off until the invoice is issued. */
  addedByHand: Schema.Boolean,
  /** Percentage added to the priced value (SOPe002 'Plussage'). */
  plussagePct: Schema.Number,
  /** Percentage taken off the priced value (SOPe002 'Discount'). */
  discountPct: Schema.Number,
  /**
   * Credit notes: the line credits a price difference at its own price (an overcharge)
   * rather than returning quantity, so it leaves the quantity left to credit alone.
   */
  priceCredit: Schema.Boolean,
  /** Credit notes: the line credits tax alone (tax charged by mistake): no quantity, no goods. */
  taxCredit: Schema.Boolean,
  /**
   * `taxValue` by tax: GST and PST apart for a combined code, one part for any other, none for
   * a line without tax. What credit notes left of an invoice line's tax is this less theirs.
   */
  taxParts: Schema.Array(
    Schema.Struct({ name: Schema.String, taxValue: Schema.NullOr(Schema.Number) }),
  ),
  /**
   * The pallets the line moved stock on: a manual invoice that is not invoice-only issues
   * from them, a credit note that returns goods puts them on a new pallet. Empty otherwise.
   */
  pallets: Schema.Array(InvoiceLinePallet),
  /** Goods a BOL shipped: how they sit on their pallets, as on the BOL's line. */
  palletGroups: Schema.Array(InvoicePalletGroup),
  /**
   * What an invoice for goods going to the United States says of the line's goods: where they
   * were made and by whom (`CompanySettings.usInvoiceOrigin`, `usInvoiceMaker`). Empty on every
   * other, and when neither is known.
   */
  originMarks: Schema.Array(Schema.String),
});
export type InvoiceLine = typeof InvoiceLine.Type;

const InvoiceTaxPlace = Schema.Struct({ region: Schema.String, country: Schema.String });

/** What decides the tax on goods sent to another province (`invoiceTaxWarning`). */
export const InvoiceTaxCheck = Schema.Struct({
  /** Where the customer is billed, and its tax code. */
  customer: InvoiceTaxPlace,
  customerTaxCode: Schema.NullOr(Schema.String),
  /**
   * Where the goods went, and the tax code goods delivered there take: the address's own
   * (`ownTaxCode`), else its province's. Null when Setup has none for the province.
   */
  address: InvoiceTaxPlace,
  addressNumber: Schema.Int,
  addressTaxCode: Schema.NullOr(Schema.String),
  ownTaxCode: Schema.Boolean,
  /** The province's code replaces the customer's and charges a PST that the customer's leaves off. */
  addsPst: Schema.Boolean,
  /** The different tax codes on the lines; null for a line that has none yet. */
  lineTaxCodes: Schema.Array(Schema.NullOr(Schema.String)),
});
export type InvoiceTaxCheck = typeof InvoiceTaxCheck.Type;

/**
 * The first thing wrong with the tax codes on a pending invoice's lines (`taxProblems`, but
 * `no_pst`: a PST-exempt customer's invoices are right). A code is only judged against the place
 * when it is the customer's: one staff or the address chose is theirs.
 */
export const InvoiceTaxProblem = Schema.Struct({
  problem: Schema.Literals(taxProblems),
  taxCode: Schema.NullOr(Schema.String),
  /** Where it is taxed, and the code Setup > Tax by province has for it. */
  place: InvoiceTaxPlace,
  placeTaxCode: Schema.NullOr(Schema.String),
  /** The delivery address, when the goods don't go to the account's own. */
  addressNumber: Schema.NullOr(Schema.Int),
});
export type InvoiceTaxProblem = typeof InvoiceTaxProblem.Type;

/**
 * Why a pending invoice's tax should be looked at before it is issued, or null. The goods went
 * to another province than the customer is billed in, and lines are taxed at the customer's
 * code, because:
 *
 * - `no_address_code`: neither the delivery address nor its province has a tax code.
 * - `raised_at_customers_code`: goods delivered there take another code, but these lines do not
 *   use it (it was set after the invoice was raised, which does not change the invoice).
 *
 * Or they are at the province's code, which charges PST where the customer's does not
 * (`pst_added`): right unless the customer is PST exempt, which its code may be saying.
 *
 * Lines staff gave another code are theirs: they warn about nothing.
 */
export const invoiceTaxWarning = (
  check: InvoiceTaxCheck | null,
): "no_address_code" | "raised_at_customers_code" | "pst_added" | null => {
  if (check === null || !inDifferentProvinces(check.customer, check.address)) return null;
  const { customerTaxCode, addressTaxCode, lineTaxCodes } = check;
  if (addressTaxCode === null) {
    // A line with no code yet takes the customer's when the invoice is issued.
    return lineTaxCodes.some((code) => code === null || code === customerTaxCode)
      ? "no_address_code"
      : null;
  }
  if (
    addressTaxCode !== customerTaxCode &&
    customerTaxCode !== null &&
    lineTaxCodes.includes(customerTaxCode)
  ) {
    return "raised_at_customers_code";
  }
  return check.addsPst && lineTaxCodes.includes(addressTaxCode) ? "pst_added" : null;
};

/** How an invoice went to its customer. */
export const InvoiceSendMethod = Schema.Literals(["email", "post", "portal", "other"]);
export type InvoiceSendMethod = typeof InvoiceSendMethod.Type;

/** One time an invoice or credit note went to its customer. */
export const InvoiceSend = Schema.Struct({
  sentAt: Schema.Date,
  /** Who sent it, or marked it sent; null for someone no longer on file. */
  sentBy: Schema.NullOr(Schema.String),
  method: InvoiceSendMethod,
  /** The email address or name it went to; "" when not given. */
  sentTo: Schema.String,
  /** The signed BOL went with it. */
  withSignedBol: Schema.Boolean,
});
export type InvoiceSend = typeof InvoiceSend.Type;

/**
 * What became of the goods a credit note credits. `on_return`: a customer return on their BOL
 * says, line by line, and moved the stock.
 */
export const GoodsBack = Schema.Literals(["not_returned", "restocked", "scrapped", "on_return"]);
export type GoodsBack = typeof GoodsBack.Type;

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
  /**
   * A credit note on account (`createCreditOnAccount`): it credits the customer, not an invoice,
   * so nothing checked it against what was billed.
   */
  onAccount: Schema.Boolean,
  /** On account: the old system's invoice it is for, as typed; "" when none was given. */
  oldInvoiceNo: Schema.String,
  /** Credit notes: the invoice raised in place of the one it credits (`setCreditReplacement`). */
  replacementInvoiceNo: Schema.NullOr(RowId),
  /**
   * A deposit: the order whose invoices take it off. The one it was raised on is
   * `salesOrderNo`; a leftover moved to another order (`moveDeposit`) goes to that one.
   */
  depositOrderNo: Schema.NullOr(RowId),
  /** The last time it went to the customer (`markInvoicesSent`); null when never. */
  lastSent: Schema.NullOr(InvoiceSend),
  /** Issued or posted, raised in RL One, and never marked sent. */
  notSent: Schema.Boolean,
  customerPo: Schema.String,
  currencyCode: Schema.String,
  /**
   * Canadian dollars per one unit of `currencyCode`: the rate of the order it bills, fixed
   * when the order was entered (`ExchangeRate`); null in Canadian dollars. For reports only:
   * nothing on the invoice is converted again.
   */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The totals are null for staff without `prices.view`. */
  goodsTotal: Schema.NullOr(Schema.Number),
  taxTotal: Schema.NullOr(Schema.Number),
  total: Schema.NullOr(Schema.Number),
  issuedAt: Schema.NullOr(Schema.Date),
  postedAt: Schema.NullOr(Schema.Date),
  postingRef: Schema.String,
  /**
   * When accounting was given it as it is in QuickBooks: in a file it downloaded
   * (`markInvoicesExported`), by posting it, or corrected there since. Null when never.
   */
  exportedAt: Schema.NullOr(Schema.Date),
  /**
   * Amended, or voided, after accounting was given it, so QuickBooks has the old values. Until
   * it is marked corrected there or posted.
   */
  changedSinceExport: Schema.Boolean,
  /**
   * The accounting period it was issued in (UTLm009 calendar): year 2627, period 4. Null
   * while pending, and for documents issued before a calendar was set up.
   */
  periodYearNo: Schema.NullOr(Schema.Int),
  periodNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  /** The customer's email, where an invoice goes when `emailInvoices` is set. */
  customerEmail: Schema.String,
  emailInvoices: Schema.Boolean,
  /** Goods lines (charges not counted). */
  itemCount: Schema.Int,
  /** The part of `goodsTotal` that is charges (pallets, carriage, tooling); `null` without `prices.view`. */
  chargesTotal: Schema.NullOr(Schema.Number),
  /**
   * A pending invoice for goods sent to an address whose province or country is not the
   * customer's, for `invoiceTaxWarning`; null on every other.
   */
  taxCheck: Schema.NullOr(InvoiceTaxCheck),
  /**
   * A pending invoice with lines whose tax code does not fit where the goods go, or where the
   * customer is billed when they go to the account's address; null on every other.
   */
  taxProblem: Schema.NullOr(InvoiceTaxProblem),
  /**
   * A pending invoice that takes off deposits not issued themselves: their invoices. The customer
   * would be credited with money nobody has asked them for.
   */
  depositsNotIssued: Schema.Array(RowId),
  /**
   * A pending invoice whose customer has no payment terms: it prints neither terms nor a due date.
   */
  termsMissing: Schema.Boolean,
  /**
   * A pending invoice whose customer asks for a PO on every order, with goods that have none
   * (neither the invoice nor the line). Issuing it needs `withoutPoReason`.
   */
  poMissing: Schema.Boolean,
  /** Issued without that PO: why, when and by whom; null otherwise. */
  poWaived: Schema.NullOr(
    Schema.Struct({
      reason: Schema.String,
      waivedAt: Schema.Date,
      waivedBy: Schema.NullOr(Schema.String),
    }),
  ),
  /** On hold for a price dispute itself; null when it is not. */
  priceHold: Schema.NullOr(PriceHold),
  /** Orders a pending invoice bills that are on hold for a price dispute, which hold it too. */
  heldOrderNos: Schema.Array(RowId),
  /**
   * The BOL it bills was short, damaged, refused or not delivered, and no return, credit or
   * decision deals with it yet (`invoiceDeliveryWarning`); null on every other. Void invoices and
   * credit notes have none.
   */
  deliveryProblem: Schema.NullOr(
    Schema.Struct({
      despatchNo: RowId,
      outcome: DeliveryOutcome,
      note: Schema.String,
      /** What was counted at the door of the lines that came up short; empty when nobody counted. */
      shortLines: Schema.Array(ShortLine),
      /** Our own truck brought it back and it waits for another trip. */
      goesAgain: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /**
   * A pending invoice for goods the customer is not known to have yet (`notDeliveredText`), when no
   * `deliveryProblem` says more; null on every other, and once a delivery or signed BOL is recorded.
   */
  notDelivered: Schema.optionalKey(Schema.NullOr(NotDeliveredYet)),
  /**
   * A pending invoice that bills its BOL's freight though somebody else pays the carrier
   * (`othersPayFreight`), and why; `reason` is empty when nobody said. Null on every other.
   */
  freightOthersPay: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ despatchNo: RowId, freightTerms: FreightTerms, reason: Schema.String }),
    ),
  ),
  /**
   * Customer returns not credited yet, nor marked as needing no credit, that this invoice should
   * wait for: of the goods it bills, or (`billedAgain`) of an earlier BOL whose goods it bills a
   * second time because the return shipped them again. Empty on void invoices and credit notes.
   */
  returnsToCredit: Schema.Array(
    Schema.Struct({ returnNo: RowId, despatchNo: RowId, billedAgain: Schema.Boolean }),
  ),
  /**
   * The signed BOL of the shipment it bills. `kept`: the BOL has its proof of delivery, to go
   * with the invoice. `required`: it has none and the customer wants one, so this pending
   * invoice can't be issued yet (`Customer.signedBolRequired`). Null otherwise.
   */
  signedBol: Schema.NullOr(Schema.Literals(["kept", "required"])),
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
  /** The goods the tax was charged on; with the tax, null for staff without `prices.view`. */
  goodsValue: Schema.NullOr(Schema.Number),
  taxValue: Schema.NullOr(Schema.Number),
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
  /**
   * The customer's account address: the invoice is addressed here. This, the delivery address,
   * the payment terms and the tax number are the account's as it is now while the invoice is
   * pending, and as they were at issue from then on (docs/departures.md).
   */
  invoiceAddress: PrintedAddress,
  /** Where the goods went; null means the account address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  paymentTerms: Schema.String,
  /**
   * When payment is due: the invoice date plus the days its `paymentTerms` name
   * ("Net 30", "2% 10, net 30", "45 days"); the invoice date for cash terms (COD, prepaid,
   * pro forma). Null for credit notes and terms that name no days.
   */
  dueOn: Schema.NullOr(IsoDate),
  /** The customer's own tax (exemption) number. */
  customerTaxNumber: Schema.String,
  /** Whose sale it is, kept at issue as the address is; null when the customer has no rep. */
  rep: Schema.NullOr(Schema.Struct({ code: Code, name: Schema.String })),
  /** Tax by tax code, split into components, for the printed summary. */
  taxes: Schema.Array(InvoiceTax),
  /** The price units the lines use. */
  priceUnits: Schema.Array(InvoicePriceUnit),
  deliveryAddressId: Schema.NullOr(RowId),
  narrative: Schema.String,
  /** When something it prints was last amended after issue; null if never. Its reprint says so. */
  amendedOn: Schema.NullOr(IsoDate),
  /**
   * Credit notes: what became of the goods it credits. Restocked goods go back on a new pallet
   * per part line (PCKt013 'Return Goods'); the lines' `pallets` name them. Null when it credits
   * no goods, and on ones raised before it was asked.
   */
  goodsBack: Schema.NullOr(GoodsBack),
  /** Invoices: the credit notes this one was raised in place of (`setCreditReplacement`). */
  replacesCreditNos: Schema.Array(RowId),
  /** Each time it went to the customer, newest first. */
  sends: Schema.Array(InvoiceSend),
  /** A deposit: what invoices have taken off it and what is left; null on every other. */
  deposit: Schema.NullOr(
    Schema.Struct({
      /** Goods taken off on invoices not void; null for staff without `prices.view`. */
      used: Schema.NullOr(Schema.Number),
      usedTax: Schema.NullOr(Schema.Number),
      /** Less what credit notes gave back too. */
      left: Schema.NullOr(Schema.Number),
      usedOn: Schema.Array(InvoiceNo),
    }),
  ),
  /**
   * Manual invoices: true when the invoice only bills (PCKt007 'Invoice Only?'); false when it
   * also issued its parts' stock from pallets. True on every other kind of invoice.
   */
  invoiceOnly: Schema.Boolean,
  /** The despatch's haulier, or the one typed on a manual invoice. */
  haulier: Schema.String,
  /** Manual invoices: the delivery note number typed with it (PCKt007 'Note No'). */
  noteNo: Schema.String,
  /** Credit notes: their own reference (PCKt013 'creditref'). */
  creditRef: Schema.String,
  /** The despatch date ('Despatched On'); null without a despatch. */
  despatchedOn: Schema.NullOr(IsoDate),
  /** The despatch's weights (lb) and volume (ft³); null when not recorded. */
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  /**
   * Pallets (stillages) the despatch went on: the count on its BOL, else the stock pallets it
   * was taken from; null without a despatch.
   */
  stillages: Schema.NullOr(Schema.Int),
  /**
   * An invoice for goods going to the United States prints each pallet's weight: the gross
   * weight over the pallets, lb. Null on every other, and when either is not recorded.
   */
  weightPerPallet: Schema.NullOr(Schema.Number),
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
  /** Raised against this sales order (despatch invoices, linked manual invoices, credits). */
  salesOrderNo: Schema.optionalKey(RowId),
  /** With a line for this part. */
  partId: Schema.optionalKey(RowId),
  /** Only those issued and never marked sent. */
  notSent: Schema.optionalKey(Schema.Boolean),
  /** Invoice numbers from/to, inclusive. */
  fromInvoiceNo: Schema.optionalKey(InvoiceNo),
  toInvoiceNo: Schema.optionalKey(InvoiceNo),
  /** `date` (newest first, the default) or `invoiceNo` (lowest first, for print runs). */
  order: Schema.optionalKey(Schema.Literals(["date", "invoiceNo"])),
  ...Paging,
});
export type ListInvoicesPayload = typeof ListInvoicesPayload.Type;

const Percent = NonNegative.check(Schema.isLessThanOrEqualTo(100));

export const ManualInvoiceLineInput = Schema.Struct({
  /**
   * Bill this line of the invoice's sales order (`salesOrderNo`) ahead of despatch: it counts
   * as invoiced on the order, and the despatch that ships it bills only what is left. Up to
   * what the line has left to invoice (`OverInvoiced`); invoice only. The part, price, unit
   * and cost default to the order line's.
   */
  salesOrderLineId: Schema.optionalKey(RowId),
  /**
   * Bill this one-off charge of the invoice's sales order: it is marked invoiced, so no
   * despatch bills it again. Quantity 1; the description and price default to the charge's.
   */
  salesOrderChargeId: Schema.optionalKey(RowId),
  /** Defaults to the part's description when a part is given. */
  description: Schema.String,
  /**
   * The slip or release number the line's goods went on, printed on it and kept as its
   * `deliveryRef`. Defaults to the order line's.
   */
  deliveryRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  quantity: Positive.check(atMost("quantity")),
  /**
   * Omit with a part to take the price `manualInvoiceLineDefaults` gives (the spec's
   * quantity break, else the customer's price); required without a part, or when neither
   * has a price.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /**
   * Defaults to the part's spec price unit with a part, else EAC (each). A `price` per area,
   * weight or pallet is saved as one per 1,000 pieces from the part's size, weight or pallet
   * quantity; refused when that is not on file, or without a part.
   */
  priceUnitCode: Schema.optionalKey(Code),
  /** Defaults to the customer's tax code. */
  taxCode: Schema.optionalKey(Code),
  partId: Schema.optionalKey(RowId),
  /**
   * A charge item (an active `charge_type` code) the line bills, instead of a part: its
   * description, price, unit, tax code and income account fill whatever the line leaves out.
   */
  chargeType: Schema.optionalKey(Code),
  /**
   * The income account the line is charged to (an active `income_account` code). Defaults to
   * the charge item's, else the default income account.
   */
  incomeAccount: Schema.optionalKey(Code),
  /**
   * Defaults to the part's cost. Required for a part that has none ('ENTER COST PRICE');
   * 0 for a line without a part.
   */
  costPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  plussagePct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
  discountPct: Schema.optionalKey(Percent),
  /**
   * Not invoice-only: the free pallets of the line's part to issue from, adding up to the
   * quantity. Omit to issue from the part's free pallets, oldest first.
   */
  pallets: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ palletId: RowId, quantity: Positive.check(atMost("pallets")) }),
    ).check(Schema.isMinLength(1)),
  ),
});
export type ManualInvoiceLineInput = typeof ManualInvoiceLineInput.Type;

export const CreateManualInvoicePayload = Schema.Struct({
  customerCode: AccountCode,
  /** Defaults to today. */
  invoiceDate: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  narrative: Schema.optionalKey(Schema.String),
  deliveryAddressId: Schema.optionalKey(RowId),
  /** One of our sales orders for the same customer ('our order no'). */
  salesOrderNo: Schema.optionalKey(RowId),
  haulier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** The delivery note number the goods went on ('Note No'). */
  noteNo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  /**
   * PCKt007 'Invoice Only?', true by default. False also despatches: every line with a part
   * issues its quantity from the part's free pallets (stock not allocated to a job).
   */
  invoiceOnly: Schema.optionalKey(Schema.Boolean),
  lines: Schema.Array(ManualInvoiceLineInput).check(Schema.isMinLength(1)),
});
export type CreateManualInvoicePayload = typeof CreateManualInvoicePayload.Type;

/**
 * A manual invoice line asks to bill more of an order line than it has left to invoice: its
 * quantity less what has shipped and what is already billed ahead.
 */
export class OverInvoiced extends Schema.TaggedError<OverInvoiced>()("OverInvoiced", {
  orderNo: Schema.Number,
  lineNo: Schema.Number,
  requested: Schema.Number,
  /** What the order line has left to invoice. */
  left: Schema.Number,
}) {}

export const InvoiceableOrdersPayload = Schema.Struct({ customerCode: AccountCode });
export type InvoiceableOrdersPayload = typeof InvoiceableOrdersPayload.Type;

/** An order line a manual invoice can bill ahead of despatch. */
export const InvoiceableOrderLine = Schema.Struct({
  salesOrderLineId: RowId,
  lineNo: RowId,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** Billed ahead on manual invoices and not shipped yet. */
  billedAheadQty: Schema.Number,
  /** What a manual invoice can still bill: quantity less shipped less billed ahead. */
  leftToInvoice: Schema.Number,
  /** Null for staff without `prices.view`; the cost without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  costPrice: Schema.NullOr(Schema.Number),
  customerPo: Schema.String,
});
export type InvoiceableOrderLine = typeof InvoiceableOrderLine.Type;

/** A one-off order charge not invoiced yet. */
export const InvoiceableOrderCharge = Schema.Struct({
  id: RowId,
  description: Schema.String,
  /** Null for staff without `prices.view`. */
  value: Schema.NullOr(Schema.Number),
});
export type InvoiceableOrderCharge = typeof InvoiceableOrderCharge.Type;

/**
 * An open sales order of the customer, with what a manual invoice can still bill on it: the
 * lines with something left to invoice and the one-off charges not invoiced.
 */
export const InvoiceableOrder = Schema.Struct({
  orderNo: RowId,
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** The order's currency: its prices and values are in it, and so is an invoice billing it. */
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The value of what is left to invoice, charges included; null without `prices.view`. */
  outstandingValue: Schema.NullOr(Schema.Number),
  lines: Schema.Array(InvoiceableOrderLine),
  charges: Schema.Array(InvoiceableOrderCharge),
});
export type InvoiceableOrder = typeof InvoiceableOrder.Type;

export const CreditNoteLineInput = Schema.Struct({
  invoiceLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /**
   * Credit `quantity` at this price (per the invoice line's price unit) instead of the
   * invoiced price: a price credit, e.g. for an overcharge. It does not use up the quantity
   * left to credit; its value cannot exceed the line's value left to credit. One at the whole
   * line's value is how all of it is credited by price, so it may be as large as an amount.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("amount"))),
});
export type CreditNoteLineInput = typeof CreditNoteLineInput.Type;

/** Credit tax alone on an invoice line: tax charged by mistake. The goods stay billed. */
export const TaxCreditLineInput = Schema.Struct({
  invoiceLineId: RowId,
  /** The tax to take off, up to what credit notes left of it. */
  taxValue: Positive.check(atMost("amount")),
  /**
   * Which tax, by its name in the line's `taxParts` ("PST" alone of GST and PST). Omitted: the
   * line's tax as a whole.
   */
  taxName: Schema.optionalKey(Schema.String),
});
export type TaxCreditLineInput = typeof TaxCreditLineInput.Type;

/**
 * Credit a percentage of what an invoice line billed (an allowance): the goods stay billed, and
 * its quantity stays available to credit. Never more than credit notes left of the line's value.
 */
export const PercentCreditLineInput = Schema.Struct({
  invoiceLineId: RowId,
  percent: Positive.check(Schema.isLessThanOrEqualTo(100)),
});
export type PercentCreditLineInput = typeof PercentCreditLineInput.Type;

export const CreateCreditNotePayload = Schema.Struct({
  /** The issued or posted invoice (or manual invoice) to credit. */
  invoiceNo: InvoiceNo,
  narrative: Schema.String,
  /** Defaults to today. */
  creditDate: Schema.optionalKey(IsoDate),
  /**
   * What became of the goods: `not_returned`, `restocked` (each line crediting a part's quantity
   * puts it back on a new pallet, at the line's cost) or `scrapped` (they came back and went to
   * scrap: no stock moves). Required when a line credits a part's quantity.
   */
  goodsBack: Schema.optionalKey(Schema.Literals(["not_returned", "restocked", "scrapped"])),
  /** Where restocked goods go; defaults to the warehouse (WHSE). */
  returnLocationCode: Schema.optionalKey(Code),
  /** The credit note's own reference ('creditref'). */
  creditRef: Schema.optionalKey(Schema.String),
  /** Defaults to the credited invoice's PO. */
  customerPo: Schema.optionalKey(Schema.String),
  lines: Schema.Array(
    Schema.Union([CreditNoteLineInput, PercentCreditLineInput, TaxCreditLineInput]),
  ).check(Schema.isMinLength(1)),
});
export type CreateCreditNotePayload = typeof CreateCreditNotePayload.Type;

/** A typed line of a credit note on account. */
export const CreditOnAccountLineInput = Schema.Struct({
  description: Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(200),
  ),
  quantity: Positive.check(atMost("quantity")),
  price: Positive.check(atMost("price")),
  /** Per a number of pieces, or a lot price; defaults to EAC (each). */
  priceUnitCode: Schema.optionalKey(Code),
  /** Defaults to the customer's tax code. */
  taxCode: Schema.optionalKey(Code),
  /** An active `income_account` code; defaults to the default income account. */
  incomeAccount: Schema.optionalKey(Code),
});
export type CreditOnAccountLineInput = typeof CreditOnAccountLineInput.Type;

/**
 * A credit note for a customer rather than against an invoice in RL One: for an invoice of the
 * old system, or a goodwill credit. Nothing limits it to what was billed. In the customer's
 * currency.
 */
export const CreateCreditOnAccountPayload = Schema.Struct({
  customerCode: AccountCode,
  /** Why the customer is credited; printed on it. */
  narrative: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1)),
  /** Defaults to today. */
  creditDate: Schema.optionalKey(IsoDate),
  /**
   * The old system's invoice it is for: a reference only. Refused when it is an invoice of the
   * customer's in RL One, which is credited from the invoice, where what is left is checked.
   */
  oldInvoiceNo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  /** The credit note's own reference ('creditref'). */
  creditRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  lines: Schema.Array(CreditOnAccountLineInput).check(Schema.isMinLength(1)),
});
export type CreateCreditOnAccountPayload = typeof CreateCreditOnAccountPayload.Type;

/**
 * A deposit on an open order: a manual invoice of one line, billed before the goods ship. Each
 * invoice that bills the order then takes off what is left of it, up to what it bills for the
 * order, until it is used up (docs/departures.md, "Deposits").
 */
export const CreateDepositPayload = Schema.Struct({
  salesOrderNo: RowId,
  /** Before tax: an amount, or a percentage of the order's value (its lines and charges). */
  of: Schema.Union([
    Schema.Struct({ amount: Positive.check(atMost("amount")) }),
    Schema.Struct({ percent: Positive.check(Schema.isLessThanOrEqualTo(100)) }),
  ]),
  /** Defaults to "Deposit on order N". */
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** Defaults to the code goods going where the order goes take. */
  taxCode: Schema.optionalKey(Code),
  /** An active `income_account` code; else the one Setup gives deposits, else the default. */
  incomeAccount: Schema.optionalKey(Code),
  /** Defaults to today. */
  invoiceDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
});
export type CreateDepositPayload = typeof CreateDepositPayload.Type;

/** A deposit an order's invoices take off, or that was raised on it. */
export const OrderDeposit = Schema.Struct({
  invoiceNo: InvoiceNo,
  status: InvoiceStatus,
  invoiceDate: IsoDate,
  /** The order it was raised on. */
  raisedOnOrderNo: Schema.NullOr(RowId),
  /** The order whose invoices take off what is left. */
  orderNo: RowId,
  currencyCode: Schema.String,
  /** Before tax; amounts are null for staff without `prices.view`. */
  amount: Schema.NullOr(Schema.Number),
  used: Schema.NullOr(Schema.Number),
  credited: Schema.NullOr(Schema.Number),
  left: Schema.NullOr(Schema.Number),
  /** The tax left with it. */
  leftTax: Schema.NullOr(Schema.Number),
  /** The code and rate it was taxed at, which the line taking it off keeps. */
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
});
export type OrderDeposit = typeof OrderDeposit.Type;

export const OrderDeposits = Schema.Struct({
  /** What a percentage is taken of: the order's lines and one-off charges, before tax. */
  orderValue: Schema.NullOr(Schema.Number),
  /** The most a new deposit can be: what is left to invoice, less deposits not used yet. */
  mostDeposit: Schema.NullOr(Schema.Number),
  deposits: Schema.Array(OrderDeposit),
});
export type OrderDeposits = typeof OrderDeposits.Type;

/**
 * Something a customer was billed for that will not ship: goods billed ahead on an order line
 * that has closed (or was cancelled) since, or a deposit left on an order that has.
 */
export const BilledNotShipped = Schema.Struct({
  kind: Schema.Literals(["goods", "deposit"]),
  orderNo: RowId,
  /** Goods: the order line. */
  lineNo: Schema.NullOr(RowId),
  customerCode: Schema.String,
  customerName: Schema.String,
  description: Schema.String,
  /** The invoice that billed it, and its line: what to credit. */
  invoiceNo: InvoiceNo,
  invoiceStatus: InvoiceStatus,
  invoiceLineId: RowId,
  /** Goods: how many were billed and did not ship. */
  quantity: Schema.NullOr(Schema.Number),
  /** Before tax; null for staff without `prices.view`. */
  goodsValue: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
});
export type BilledNotShipped = typeof BilledNotShipped.Type;

const InvoiceNos = Schema.Array(InvoiceNo).check(Schema.isMinLength(1));

/** A change to one line of a pending invoice; omitted fields stay as they are. */
export const PendingInvoiceLineChange = Schema.Struct({
  invoiceLineId: RowId,
  /**
   * A charge's quantity, such as the number of pallets, or fewer of a BOL's goods than were
   * shipped (a short delivery), which needs a `quantityReason`. More than was shipped is refused,
   * and so is a line of goods that is on no BOL.
   */
  quantity: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** Per the line's price unit; the goods and tax are worked out again. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** The line's tax code; its rate is read from the code. */
  taxCode: Schema.optionalKey(Code),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  /** A blank gap printed above the line; layout only. */
  spaceBefore: Schema.optionalKey(Schema.Boolean),
  /** The income account the line is charged to (an active `income_account` code). */
  incomeAccount: Schema.optionalKey(Code),
});
export type PendingInvoiceLineChange = typeof PendingInvoiceLineChange.Type;

/**
 * A line to add to a pending invoice: a charge item, or one typed. It bills its quantity times
 * its price, in the invoice's currency, and moves no stock.
 */
export const PendingInvoiceNewLine = Schema.Struct({
  /** A charge item (an active `charge_type` code), which fills what the line leaves out. */
  chargeType: Schema.optionalKey(Code),
  /** Required, unless a charge item gives it. */
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  quantity: Positive.check(atMost("quantity")),
  /** For one; required unless the charge item has a price. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the charge item's, else the delivery address's or its province's, else the customer's. */
  taxCode: Schema.optionalKey(Code),
  /** Defaults to the charge item's, else the default income account. */
  incomeAccount: Schema.optionalKey(Code),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
});
export type PendingInvoiceNewLine = typeof PendingInvoiceNewLine.Type;

/**
 * Correct a pending (not yet issued) invoice or manual invoice: the customer's PO and notes
 * on the header, each line's price, tax code, PO, income account and the gap printed above it,
 * a charge's quantity (the pallets), and a lower quantity of goods that did not all arrive. A forgotten charge can be added, and a line added
 * that way taken off again. The totals are worked out again.
 * Once issued, an invoice is corrected only by a credit note.
 */
export const UpdatePendingInvoicePayload = Schema.Struct({
  invoiceNo: InvoiceNo,
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  /** The notes printed on the invoice. */
  narrative: Schema.optionalKey(Schema.String),
  lines: Schema.optionalKey(Schema.Array(PendingInvoiceLineChange)),
  /** Why goods are billed for another quantity than before; kept with the invoice's amendments. */
  quantityReason: Schema.optionalKey(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
  ),
  /** Lines to add after the last one. */
  addLines: Schema.optionalKey(Schema.Array(PendingInvoiceNewLine).check(Schema.isMaxLength(100))),
  /** Lines to take off: only ones added this way (`addedByHand`). */
  removeLineIds: Schema.optionalKey(Schema.Array(RowId)),
});
export type UpdatePendingInvoicePayload = typeof UpdatePendingInvoicePayload.Type;

export const ManualInvoiceLineDefaultsPayload = Schema.Struct({
  customerCode: AccountCode,
  partId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /** Prices as they stood on this date; defaults to today. */
  invoiceDate: Schema.optionalKey(IsoDate),
  /** A deliver-to price for this address wins over the customer's default list. */
  deliveryAddressId: Schema.optionalKey(RowId),
  /** The order the invoice names: priced in its currency at its rate. */
  salesOrderNo: Schema.optionalKey(RowId),
});
export type ManualInvoiceLineDefaultsPayload = typeof ManualInvoiceLineDefaultsPayload.Type;

/** What a manual invoice line for a part starts from; every value stays editable. */
export const ManualInvoiceLineDefaults = Schema.Struct({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /**
   * Null when neither the spec nor the customer has a price for the quantity. In the
   * invoice's currency: a Canadian dollar break or band is converted for one in US dollars.
   */
  price: Schema.NullOr(Schema.Number),
  /** The currency `price` is in: the order's, else the account's. */
  currencyCode: Schema.String,
  /** `break` = the spec's quantity break; `band` = the customer's price list. */
  priceSource: Schema.NullOr(Schema.Literals(["break", "band"])),
  priceUnitCode: Schema.String,
  /** What one piece comes to: a price typed per MSF, ft², pound or pallet is converted by it. */
  measures: PieceMeasures,
  /** Null when the part has no cost: the line then needs one typed. */
  costPrice: Schema.NullOr(Schema.Number),
});
export type ManualInvoiceLineDefaults = typeof ManualInvoiceLineDefaults.Type;

export const IssueInvoicesPayload = Schema.Struct({
  invoiceNos: InvoiceNos,
  /** The invoice date to give them all; omitted, each keeps its own (a despatch's date). */
  invoiceDate: Schema.optionalKey(IsoDate),
  /**
   * Issue the ones missing a PO their customer requires (`poMissing`) all the same, and why:
   * kept on each. Without it they are refused (`InvalidState`).
   */
  withoutPoReason: Schema.optionalKey(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
  ),
});
export type IssueInvoicesPayload = typeof IssueInvoicesPayload.Type;

/**
 * Invoices and credit notes: lists, manual invoices, credits and the issue/post hand-off.
 * Despatch invoices are created and cancelled by `DespatchRpcs`.
 */
export class InvoiceRpcs extends RpcGroup.make(
  Rpc.make("listInvoices", {
    payload: ListInvoicesPayload,
    success: Schema.Array(InvoiceSummary),
  }),
  /** `listInvoices` a page at a time, with no cap. */
  Rpc.make("pageInvoices", {
    payload: { ...ListInvoicesPayload.fields, ...PageRequest },
    success: ListPage(InvoiceSummary),
  }),
  Rpc.make("getInvoice", {
    payload: { invoiceNo: InvoiceNo },
    success: InvoiceDetail,
    error: NotFound,
  }),
  Rpc.make("manualInvoiceLineDefaults", {
    payload: ManualInvoiceLineDefaultsPayload,
    success: ManualInvoiceLineDefaults,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** The customer's open orders a manual invoice can bill from ("Our order no."). */
  Rpc.make("invoiceableOrders", {
    payload: InvoiceableOrdersPayload,
    success: Schema.Array(InvoiceableOrder),
  }),
  Rpc.make("createManualInvoice", {
    payload: CreateManualInvoicePayload,
    success: InvoiceDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      UnknownReference,
      ValidationFailed,
      InsufficientStock,
      OverInvoiced,
    ]),
  }),
  Rpc.make("createCreditNote", {
    payload: CreateCreditNotePayload,
    success: InvoiceDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  /** A credit note for a customer, not checked against an invoice (docs/departures.md). */
  Rpc.make("createCreditOnAccount", {
    payload: CreateCreditOnAccountPayload,
    success: InvoiceDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  /** A deposit on an open order, which its invoices then take off (docs/finance.md). */
  Rpc.make("createDeposit", {
    payload: CreateDepositPayload,
    success: InvoiceDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  /** Carry what is left of a deposit to another open order of the same customer. */
  Rpc.make("moveDeposit", {
    payload: { invoiceNo: InvoiceNo, salesOrderNo: RowId },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** An order's deposits, and how much more one can be. */
  Rpc.make("orderDeposits", {
    payload: { salesOrderNo: RowId },
    success: OrderDeposits,
    error: NotFound,
  }),
  /** Goods and deposits billed for orders that will not ship them: to credit, oldest first. */
  Rpc.make("listBilledNotShipped", { success: Schema.Array(BilledNotShipped) }),
  /** Record that issued invoices went to their customers; again each time they go. */
  Rpc.make("markInvoicesSent", {
    payload: {
      invoiceNos: InvoiceNos,
      method: InvoiceSendMethod,
      sentTo: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(200))),
      withSignedBol: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Name the invoice raised in place of the one a credit note credits; null takes it off. One for
   * another customer is refused unless `otherCustomer` says the wrong customer was billed.
   */
  Rpc.make("setCreditReplacement", {
    payload: {
      creditNoteNo: InvoiceNo,
      replacementInvoiceNo: Schema.NullOr(InvoiceNo),
      otherCustomer: Schema.optionalKey(Schema.Boolean),
    },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Issue pending invoices: they become final (sent to the customer). All or none: refused with
   * `InvalidState` while one is on a price hold (its own or its order's), or misses a PO its
   * customer requires and no reason is given.
   */
  Rpc.make("issueInvoices", {
    payload: IssueInvoicesPayload,
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState]),
  }),
  /** Puts a pending invoice on hold for a price dispute, or with a null reason clears it. */
  Rpc.make("setInvoicePriceHold", {
    payload: { invoiceNo: InvoiceNo, reason: PriceHoldReason },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Correct a pending invoice before it is issued (price, PO, tax code, notes). */
  Rpc.make("updatePendingInvoice", {
    payload: UpdatePendingInvoicePayload,
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Record that accounting has posted issued invoices. `currentPeriodOnly` (OrderlineBOX's
   * 'Only Update Where Period Matches') refuses any not issued in the current period.
   * docs/finance.md: the export file for the batch comes from `exportInvoiceLines`.
   */
  Rpc.make("markInvoicesPosted", {
    payload: {
      invoiceNos: InvoiceNos,
      postingRef: Schema.String,
      currentPeriodOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Undo `markInvoicesPosted`: posted ones wait for posting again, with their posting reference
   * cleared. The reason, who and when are kept with the invoice's amendments. All or none.
   */
  Rpc.make("undoInvoicesPosted", {
    payload: { invoiceNos: InvoiceNos, reason: UndoReason },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Record that accounting is given these, in a file about to be downloaded. An amendment after
   * it sets `changedSinceExport`, which a later file leaves set: only `corrected` clears it, once
   * someone has changed these in QuickBooks too.
   */
  Rpc.make("markInvoicesExported", {
    payload: { invoiceNos: InvoiceNos, corrected: Schema.optionalKey(Schema.Boolean) },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** A pending manual invoice, or a credit note accounting has not posted yet. */
  Rpc.make("voidInvoice", {
    payload: { invoiceNo: InvoiceNo, reason: Schema.NonEmptyString },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
