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
import { NeedsConfirming, SaveRefusals } from "./Surprising.ts";

/**
 * A despatch raises an invoice (500000+, not the BOL's number); manual invoices (700000+) and
 * credit notes (900000+) have their own series. Pending -> issued (sent; amended only with a
 * reason, `amendIssuedInvoice`) -> posted (handed to accounting; corrected only by credit note,
 * unless the posting is undone, `undoInvoicesPosted`). Void cancels a pending one, or a credit note
 * not posted yet (docs/departures.md).
 */

/** Unique across the three series. */
export const InvoiceNo = RowId;

export const InvoiceType = Schema.Literals(["invoice", "manual_invoice", "credit_note"]);
export type InvoiceType = typeof InvoiceType.Type;

export const InvoiceStatus = Schema.Literals(["pending", "issued", "posted", "void"]);
export type InvoiceStatus = typeof InvoiceStatus.Type;

/** Stock a manual invoice line issued, or a credit note line put back. */
export const InvoiceLinePallet = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
});

/** `pallets` pallets of `quantity` each (`PalletGroup` on the BOL). */
const InvoicePalletGroup = Schema.Struct({ pallets: Schema.Int, quantity: Schema.Number });

/**
 * Money on credit notes is positive; the type gives the sign. Price, goods and tax are null without
 * `prices.view`; the cost without `costs.view`.
 */
export const InvoiceLine = Schema.Struct({
  id: RowId,
  lineNo: RowId,
  salesOrderLineId: Schema.NullOr(RowId),
  despatchLineId: Schema.NullOr(RowId),
  /** Credit notes: the invoice line credited. */
  creditedLineId: Schema.NullOr(RowId),
  /** A deposit taken off (less than nothing): its invoice. Never credited or changed. */
  depositInvoiceNo: Schema.NullOr(RowId),
  /** The order charge this line bills. */
  salesOrderChargeId: Schema.NullOr(RowId),
  /**
   * Bills its order line ahead of despatch, so the despatch that ships the goods does not bill them
   * again (docs/departures.md).
   */
  billsAhead: Schema.Boolean,
  /** Null on manual lines. */
  orderNo: Schema.NullOr(RowId),
  customerPo: Schema.String,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  /** Null for a part with no spec. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  /**
   * What the customer calls the item, printed as "Your ref"; "" when not set or not a made item.
   */
  customerRef: Schema.String,
  /**
   * The customer's release number when it was invoiced; "" when none. A call-off's own reference is
   * in the description.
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
   * null when none came back, or they were settled another way.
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
   * An `income_account` code, for accounting to key it into QuickBooks; null on lines raised before
   * there were accounts. Never printed on the customer's invoice. The name is "" when there is
   * none.
   */
  incomeAccount: Schema.NullOr(Schema.String),
  incomeAccountName: Schema.String,
  /** A blank gap printed above the line. Layout only. */
  spaceBefore: Schema.Boolean,
  /** By `addLines`: it can be taken off until the invoice is issued. */
  addedByHand: Schema.Boolean,
  /** Added to the priced value (SOPe002 'Plussage'). */
  plussagePct: Schema.Number,
  /** Taken off the priced value (SOPe002 'Discount'). */
  discountPct: Schema.Number,
  /**
   * Credits a price difference at its own price rather than returning quantity, so it leaves the
   * quantity left to credit alone.
   */
  priceCredit: Schema.Boolean,
  /** Credits tax charged by mistake alone: no quantity, no goods. */
  taxCredit: Schema.Boolean,
  /**
   * `taxValue` by tax: GST and PST apart for a combined code, one part for any other, none without
   * tax. What credit notes left of a line's tax is this less theirs.
   */
  taxParts: Schema.Array(
    Schema.Struct({ name: Schema.String, taxValue: Schema.NullOr(Schema.Number) }),
  ),
  /**
   * A manual invoice that is not invoice-only issues from them, a credit note that returns goods
   * puts them on a new pallet. Empty otherwise.
   */
  pallets: Schema.Array(InvoiceLinePallet),
  /** As on the BOL's line. */
  palletGroups: Schema.Array(InvoicePalletGroup),
  /**
   * For goods going to the United States: where they were made and by whom
   * (`CompanySettings.usInvoiceOrigin`, `usInvoiceMaker`). Empty on every other, and when neither
   * is known.
   */
  originMarks: Schema.Array(Schema.String),
});
export type InvoiceLine = typeof InvoiceLine.Type;

const InvoiceTaxPlace = Schema.Struct({ region: Schema.String, country: Schema.String });

/** What decides the tax on goods sent to another province (`invoiceTaxWarning`). */
export const InvoiceTaxCheck = Schema.Struct({
  /** Where the customer is billed. */
  customer: InvoiceTaxPlace,
  customerTaxCode: Schema.NullOr(Schema.String),
  /**
   * The code goods delivered there take: the address's own (`ownTaxCode`), else its province's.
   * Null when Setup has none for the province.
   */
  address: InvoiceTaxPlace,
  addressNumber: Schema.Int,
  addressTaxCode: Schema.NullOr(Schema.String),
  ownTaxCode: Schema.Boolean,
  /** The province's code charges a PST that the customer's leaves off. */
  addsPst: Schema.Boolean,
  /** The different codes on the lines; null for a line that has none yet. */
  lineTaxCodes: Schema.Array(Schema.NullOr(Schema.String)),
});
export type InvoiceTaxCheck = typeof InvoiceTaxCheck.Type;

/**
 * The first thing wrong with the tax codes on a pending invoice's lines (`taxProblems`, but
 * `no_pst`: a PST-exempt customer's invoices are right). Only the customer's code is judged against
 * the place: one staff or the address chose is theirs.
 */
export const InvoiceTaxProblem = Schema.Struct({
  problem: Schema.Literals(taxProblems),
  taxCode: Schema.NullOr(Schema.String),
  /** Where it is taxed, and the code Setup > Tax by province has for it. */
  place: InvoiceTaxPlace,
  placeTaxCode: Schema.NullOr(Schema.String),
  /** Null when the goods go to the account's own. */
  addressNumber: Schema.NullOr(Schema.Int),
});
export type InvoiceTaxProblem = typeof InvoiceTaxProblem.Type;

/**
 * Why a pending invoice's tax should be looked at before it is issued, or null. The goods went to
 * another province than the customer is billed in, and: `no_address_code`: neither the delivery
 * address nor its province has a tax code; `raised_at_customers_code`: goods delivered there take
 * another code, set after the invoice was raised; `pst_added`: they are at the province's code,
 * which charges PST where the customer's does not: right unless the customer is PST exempt. Lines
 * staff gave another code warn about nothing.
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

export const InvoiceSendMethod = Schema.Literals(["email", "post", "portal", "other"]);
export type InvoiceSendMethod = typeof InvoiceSendMethod.Type;

export const InvoiceSend = Schema.Struct({
  sentAt: Schema.Date,
  /** Null for someone no longer on file. */
  sentBy: Schema.NullOr(Schema.String),
  method: InvoiceSendMethod,
  /** An email address or name; "" when not given. */
  sentTo: Schema.String,
  /** It went with the invoice. */
  withSignedBol: Schema.Boolean,
});
export type InvoiceSend = typeof InvoiceSend.Type;

/** `on_return`: a customer return on their BOL says, line by line, and moved the stock. */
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
  /** It credits the customer, not an invoice, so nothing checked it against what was billed. */
  onAccount: Schema.Boolean,
  /** On account: the old system's invoice it is for, as typed; "" when none was given. */
  oldInvoiceNo: Schema.String,
  /** Credit notes: raised in place of the one it credits (`setCreditReplacement`). */
  replacementInvoiceNo: Schema.NullOr(RowId),
  /**
   * A deposit: the order whose invoices take it off. Raised on `salesOrderNo`; a leftover can move
   * to another order (`moveDeposit`).
   */
  depositOrderNo: Schema.NullOr(RowId),
  /** Null when never (`markInvoicesSent`). */
  lastSent: Schema.NullOr(InvoiceSend),
  /** Issued or posted, raised in RL One, and never marked sent. */
  notSent: Schema.Boolean,
  customerPo: Schema.String,
  currencyCode: Schema.String,
  /**
   * Canadian dollars per one unit of `currencyCode`, fixed when its order was entered
   * (`ExchangeRate`); null in Canadian dollars. For reports only.
   */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Null without `prices.view`. */
  goodsTotal: Schema.NullOr(Schema.Number),
  taxTotal: Schema.NullOr(Schema.Number),
  total: Schema.NullOr(Schema.Number),
  issuedAt: Schema.NullOr(Schema.Date),
  postedAt: Schema.NullOr(Schema.Date),
  postingRef: Schema.String,
  /**
   * When accounting was given it as it is in QuickBooks: in a file, by posting it, or corrected
   * there since. Null when never.
   */
  exportedAt: Schema.NullOr(Schema.Date),
  /**
   * Amended or voided since, so QuickBooks has the old values, until it is marked corrected there
   * or posted.
   */
  changedSinceExport: Schema.Boolean,
  /**
   * The accounting period it was issued in: year 2627, period 4. Null while pending, and for
   * documents issued before a calendar was set up.
   */
  periodYearNo: Schema.NullOr(Schema.Int),
  periodNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  /** Where an invoice goes when `emailInvoices` is set. */
  customerEmail: Schema.String,
  emailInvoices: Schema.Boolean,
  /** Charges not counted. */
  itemCount: Schema.Int,
  /** The part of `goodsTotal` that is charges (pallets, carriage, tooling). */
  chargesTotal: Schema.NullOr(Schema.Number),
  /**
   * For a pending invoice whose goods go to another province or country than the customer's
   * (`invoiceTaxWarning`).
   */
  taxCheck: Schema.NullOr(InvoiceTaxCheck),
  /**
   * Pending, with a tax code that does not fit where the goods go, or where the customer is billed
   * when they go to the account's address.
   */
  taxProblem: Schema.NullOr(InvoiceTaxProblem),
  /**
   * Pending, and it takes off deposits not issued themselves: the customer would be credited with
   * money nobody has asked them for.
   */
  depositsNotIssued: Schema.Array(RowId),
  /** Pending, and its customer has no payment terms: it prints neither terms nor a due date. */
  termsMissing: Schema.Boolean,
  /**
   * Pending, and its goods have no PO though the customer asks for one. Issuing it needs
   * `withoutPoReason`.
   */
  poMissing: Schema.Boolean,
  /** Issued without that PO. */
  poWaived: Schema.NullOr(
    Schema.Struct({
      reason: Schema.String,
      waivedAt: Schema.Date,
      waivedBy: Schema.NullOr(Schema.String),
    }),
  ),
  /** For a price dispute on the invoice itself. */
  priceHold: Schema.NullOr(PriceHold),
  /** On a price hold, which holds this pending invoice too. */
  heldOrderNos: Schema.Array(RowId),
  /**
   * The BOL it bills was short, damaged, refused or not delivered, and no return, credit or
   * decision deals with it yet (`invoiceDeliveryWarning`).
   */
  deliveryProblem: Schema.NullOr(
    Schema.Struct({
      despatchNo: RowId,
      outcome: DeliveryOutcome,
      note: Schema.String,
      /** As counted at the door; empty when nobody counted. */
      shortLines: Schema.Array(ShortLine),
      /** Our own truck brought it back and it waits for another trip. */
      goesAgain: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /**
   * Pending, for goods the customer is not known to have yet (`notDeliveredText`), when no
   * `deliveryProblem` says more.
   */
  notDelivered: Schema.optionalKey(Schema.NullOr(NotDeliveredYet)),
  /**
   * Pending, and it bills freight though somebody else pays the carrier (`othersPayFreight`);
   * `reason` is empty when nobody said.
   */
  freightOthersPay: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ despatchNo: RowId, freightTerms: FreightTerms, reason: Schema.String }),
    ),
  ),
  /**
   * Customer returns this invoice should wait for, neither credited yet nor marked as needing no
   * credit: of the goods it bills, or (`billedAgain`) of an earlier BOL whose goods it bills a
   * second time because the return shipped them again.
   */
  returnsToCredit: Schema.Array(
    Schema.Struct({ returnNo: RowId, despatchNo: RowId, billedAgain: Schema.Boolean }),
  ),
  /**
   * `kept`: the BOL it bills has its proof of delivery, to go with the invoice. `required`: it has
   * none and the customer wants one, so this pending invoice can't be issued yet
   * (`Customer.signedBolRequired`).
   */
  signedBol: Schema.NullOr(Schema.Literals(["kept", "required"])),
});
export type InvoiceSummary = typeof InvoiceSummary.Type;

/** A combined tax code (GST + PST) gives one line per component. */
export const InvoiceTax = Schema.Struct({
  taxCode: Schema.NullOr(Schema.String),
  /** "GST", "PST", or the tax code's description ("HST 13%"); "No tax" without a code. */
  name: Schema.String,
  ratePct: Schema.Number,
  /** What the tax was charged on. Both are null without `prices.view`. */
  goodsValue: Schema.NullOr(Schema.Number),
  taxValue: Schema.NullOr(Schema.Number),
  /** To print with it; empty when none is set. */
  registrationNo: Schema.String,
});
export type InvoiceTax = typeof InvoiceTax.Type;

export const InvoicePriceUnit = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
  /** 0 is a lot price for the whole line. */
  perValue: Schema.Number,
});
export type InvoicePriceUnit = typeof InvoicePriceUnit.Type;

export const InvoiceDetail = Schema.Struct({
  ...InvoiceSummary.fields,
  /**
   * The account's. This, the delivery address, the payment terms and the tax number are as they are
   * now while the invoice is pending, and as they were at issue from then on (docs/departures.md).
   */
  invoiceAddress: PrintedAddress,
  /** Null means the account address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  paymentTerms: Schema.String,
  /**
   * The invoice date plus the days its `paymentTerms` name ("2% 10, net 30"); the invoice date for
   * cash terms. Null for credit notes and terms that name no days.
   */
  dueOn: Schema.NullOr(IsoDate),
  /** The customer's (exemption) number. */
  customerTaxNumber: Schema.String,
  /** Kept at issue as the address is. */
  rep: Schema.NullOr(Schema.Struct({ code: Code, name: Schema.String })),
  taxes: Schema.Array(InvoiceTax),
  priceUnits: Schema.Array(InvoicePriceUnit),
  deliveryAddressId: Schema.NullOr(RowId),
  narrative: Schema.String,
  /** When something it prints was amended after issue; its reprint says so. */
  amendedOn: Schema.NullOr(IsoDate),
  /**
   * Credit notes: restocked goods go back on a new pallet per part line, named by the lines'
   * `pallets`. Null when it credits no goods, and on ones raised before it was asked.
   */
  goodsBack: Schema.NullOr(GoodsBack),
  /** The credit notes this one was raised in place of (`setCreditReplacement`). */
  replacesCreditNos: Schema.Array(RowId),
  /** Newest first. */
  sends: Schema.Array(InvoiceSend),
  /** A deposit: what invoices have taken off it and what is left. */
  deposit: Schema.NullOr(
    Schema.Struct({
      /** On invoices not void; null without `prices.view`. */
      used: Schema.NullOr(Schema.Number),
      usedTax: Schema.NullOr(Schema.Number),
      /** Less what credit notes gave back too. */
      left: Schema.NullOr(Schema.Number),
      usedOn: Schema.Array(InvoiceNo),
    }),
  ),
  /**
   * False on a manual invoice that also issued its parts' stock from pallets (PCKt007 'Invoice
   * Only?').
   */
  invoiceOnly: Schema.Boolean,
  /** The despatch's, or as typed on a manual invoice. */
  haulier: Schema.String,
  /** The delivery note number typed on a manual invoice (PCKt007 'Note No'). */
  noteNo: Schema.String,
  /** Its own reference (PCKt013 'creditref'). */
  creditRef: Schema.String,
  /** Null without a despatch. */
  despatchedOn: Schema.NullOr(IsoDate),
  /** The despatch's, in lb and ft³; null when not recorded. */
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  /** Pallets the despatch went on: as on its BOL, else the stock pallets it was taken from. */
  stillages: Schema.NullOr(Schema.Int),
  /**
   * Printed on an invoice for goods going to the United States: the gross weight over the pallets,
   * lb.
   */
  weightPerPallet: Schema.NullOr(Schema.Number),
  lines: Schema.Array(InvoiceLine),
  /** Raised against this invoice, whatever their status. */
  creditNotes: Schema.Array(InvoiceSummary),
});
export type InvoiceDetail = typeof InvoiceDetail.Type;

export const ListInvoicesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  type: Schema.optionalKey(InvoiceType),
  status: Schema.optionalKey(InvoiceStatus),
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Despatch invoices, linked manual invoices and credits. */
  salesOrderNo: Schema.optionalKey(RowId),
  /** With a line for this part. */
  partId: Schema.optionalKey(RowId),
  /** Issued and never marked sent. */
  notSent: Schema.optionalKey(Schema.Boolean),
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
   * Bill this line of `salesOrderNo` ahead of despatch: the despatch that ships it bills only what
   * is left. Up to what the line has left to invoice (`OverInvoiced`); invoice only. The part,
   * price, unit and cost default to the order line's.
   */
  salesOrderLineId: Schema.optionalKey(RowId),
  /**
   * Bill this one-off charge of `salesOrderNo`, so no despatch bills it again. Quantity 1; the
   * description and price default to the charge's.
   */
  salesOrderChargeId: Schema.optionalKey(RowId),
  description: Schema.String,
  /** The slip or release number the goods went on. Defaults to the order line's. */
  deliveryRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  quantity: Positive.check(atMost("quantity")),
  /**
   * Defaults to what `manualInvoiceLineDefaults` gives the part; required without a part, or when
   * it has no price.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /**
   * Defaults to the part's spec price unit, else EAC (each). A `price` per area, weight or pallet
   * is saved as one per 1,000 pieces; refused when the part's size, weight or pallet quantity is
   * not on file, or without a part.
   */
  priceUnitCode: Schema.optionalKey(Code),
  /** Defaults to the customer's. */
  taxCode: Schema.optionalKey(Code),
  partId: Schema.optionalKey(RowId),
  /** An active `charge_type` code, instead of a part: it fills whatever the line leaves out. */
  chargeType: Schema.optionalKey(Code),
  /** An active `income_account` code. Defaults to the charge item's, else the default one. */
  incomeAccount: Schema.optionalKey(Code),
  /**
   * Defaults to the part's cost. Required for a part that has none; 0 for a line without a part.
   */
  costPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  plussagePct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
  discountPct: Schema.optionalKey(Percent),
  /**
   * Not invoice-only: the free pallets to issue from, adding up to the quantity. Omit to take the
   * part's free pallets, oldest first.
   */
  pallets: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ palletId: RowId, quantity: Positive.check(atMost("pallets")) }),
    ).check(Schema.isMinLength(1)),
  ),
});

export const CreateManualInvoicePayload = Schema.Struct({
  customerCode: AccountCode,
  invoiceDate: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  narrative: Schema.optionalKey(Schema.String),
  deliveryAddressId: Schema.optionalKey(RowId),
  /** For the same customer ('our order no'). */
  salesOrderNo: Schema.optionalKey(RowId),
  haulier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** The delivery note the goods went on ('Note No'). */
  noteNo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  /** True by default. False also issues each part's quantity from its free pallets. */
  invoiceOnly: Schema.optionalKey(Schema.Boolean),
  lines: Schema.Array(ManualInvoiceLineInput).check(Schema.isMinLength(1)),
});
export type CreateManualInvoicePayload = typeof CreateManualInvoicePayload.Type;

/**
 * A manual invoice line bills more of an order line than it has left to invoice: its quantity less
 * what has shipped and what is already billed ahead.
 */
export class OverInvoiced extends Schema.TaggedError<OverInvoiced>()("OverInvoiced", {
  orderNo: Schema.Number,
  lineNo: Schema.Number,
  requested: Schema.Number,
  left: Schema.Number,
}) {}

export const InvoiceableOrdersPayload = Schema.Struct({ customerCode: AccountCode });
export type InvoiceableOrdersPayload = typeof InvoiceableOrdersPayload.Type;

/** One a manual invoice can bill ahead of despatch. */
export const InvoiceableOrderLine = Schema.Struct({
  salesOrderLineId: RowId,
  lineNo: RowId,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** On manual invoices, and not shipped yet. */
  billedAheadQty: Schema.Number,
  /** Quantity less shipped less billed ahead. */
  leftToInvoice: Schema.Number,
  /** Null without `prices.view`; the cost without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  costPrice: Schema.NullOr(Schema.Number),
  customerPo: Schema.String,
});

export const InvoiceableOrderCharge = Schema.Struct({
  id: RowId,
  description: Schema.String,
  value: Schema.NullOr(Schema.Number),
});

/**
 * What a manual invoice can still bill on an open order: lines with something left, and one-off
 * charges not invoiced.
 */
export const InvoiceableOrder = Schema.Struct({
  orderNo: RowId,
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** An invoice billing the order is in it too. */
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Of what is left to invoice, charges included; null without `prices.view`. */
  outstandingValue: Schema.NullOr(Schema.Number),
  lines: Schema.Array(InvoiceableOrderLine),
  charges: Schema.Array(InvoiceableOrderCharge),
});
export type InvoiceableOrder = typeof InvoiceableOrder.Type;

export const CreditNoteLineInput = Schema.Struct({
  invoiceLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /**
   * Credit `quantity` at this price instead of the invoiced one, e.g. for an overcharge. It does
   * not use up the quantity left to credit, and can't exceed the line's value left to credit. All
   * of a line can be credited as one of it at its whole value, so it may be as large as an amount.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("amount"))),
});

/** Tax charged by mistake. The goods stay billed. */
export const TaxCreditLineInput = Schema.Struct({
  invoiceLineId: RowId,
  /** Up to what credit notes left of it. */
  taxValue: Positive.check(atMost("amount")),
  /**
   * By its name in the line's `taxParts` ("PST" alone of GST and PST). Omitted: the tax as a whole.
   */
  taxName: Schema.optionalKey(Schema.String),
});

/**
 * An allowance: the goods stay billed, and their quantity stays available to credit. Never more
 * than credit notes left of the line's value.
 */
export const PercentCreditLineInput = Schema.Struct({
  invoiceLineId: RowId,
  percent: Positive.check(Schema.isLessThanOrEqualTo(100)),
});

export const CreateCreditNotePayload = Schema.Struct({
  /** Issued or posted. */
  invoiceNo: InvoiceNo,
  narrative: Schema.String,
  creditDate: Schema.optionalKey(IsoDate),
  /**
   * `restocked` puts each part's quantity back on a new pallet, at the line's cost; `scrapped` came
   * back and moves no stock. Required when a line credits a part's quantity.
   */
  goodsBack: Schema.optionalKey(Schema.Literals(["not_returned", "restocked", "scrapped"])),
  /** Of restocked goods; defaults to the warehouse (WHSE). */
  returnLocationCode: Schema.optionalKey(Code),
  /** Its own reference ('creditref'). */
  creditRef: Schema.optionalKey(Schema.String),
  /** Defaults to the credited invoice's. */
  customerPo: Schema.optionalKey(Schema.String),
  lines: Schema.Array(
    Schema.Union([CreditNoteLineInput, PercentCreditLineInput, TaxCreditLineInput]),
  ).check(Schema.isMinLength(1)),
});
export type CreateCreditNotePayload = typeof CreateCreditNotePayload.Type;

/** A typed line. */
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
  /** Defaults to the customer's. */
  taxCode: Schema.optionalKey(Code),
  /** An active `income_account` code; defaults to the default one. */
  incomeAccount: Schema.optionalKey(Code),
});

/**
 * For an invoice of the old system, or a goodwill credit. Nothing limits it to what was billed. In
 * the customer's currency.
 */
export const CreateCreditOnAccountPayload = Schema.Struct({
  customerCode: AccountCode,
  /** Why; printed on it. */
  narrative: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1)),
  creditDate: Schema.optionalKey(IsoDate),
  /**
   * The old system's invoice it is for: a reference only. Refused when it is the customer's invoice
   * in RL One, which is credited from there, where what is left is checked.
   */
  oldInvoiceNo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  /** Its own reference ('creditref'). */
  creditRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  lines: Schema.Array(CreditOnAccountLineInput).check(Schema.isMinLength(1)),
});
export type CreateCreditOnAccountPayload = typeof CreateCreditOnAccountPayload.Type;

/**
 * A manual invoice of one line, billed before an open order ships. Each invoice that bills the
 * order then takes off what is left of it, until it is used up (docs/departures.md, "Deposits").
 */
export const CreateDepositPayload = Schema.Struct({
  salesOrderNo: RowId,
  /** Before tax: an amount, or a percentage of the order's lines and charges. */
  of: Schema.Union([
    Schema.Struct({ amount: Positive.check(atMost("amount")) }),
    Schema.Struct({ percent: Positive.check(Schema.isLessThanOrEqualTo(100)) }),
  ]),
  /** Defaults to "Deposit on order N". */
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** Defaults to the code goods going where the order goes take. */
  taxCode: Schema.optionalKey(Code),
  /** Else the one Setup gives deposits, else the default. */
  incomeAccount: Schema.optionalKey(Code),
  invoiceDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
});
export type CreateDepositPayload = typeof CreateDepositPayload.Type;

/** One an order's invoices take off, or that was raised on it. */
export const OrderDeposit = Schema.Struct({
  invoiceNo: InvoiceNo,
  status: InvoiceStatus,
  invoiceDate: IsoDate,
  raisedOnOrderNo: Schema.NullOr(RowId),
  /** Whose invoices take off what is left. */
  orderNo: RowId,
  currencyCode: Schema.String,
  /** Before tax; null without `prices.view`. */
  amount: Schema.NullOr(Schema.Number),
  used: Schema.NullOr(Schema.Number),
  credited: Schema.NullOr(Schema.Number),
  left: Schema.NullOr(Schema.Number),
  /** The tax left with it. */
  leftTax: Schema.NullOr(Schema.Number),
  /** The line taking it off keeps them. */
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
});
export type OrderDeposit = typeof OrderDeposit.Type;

export const OrderDeposits = Schema.Struct({
  /** The order's lines and one-off charges, before tax: what a percentage is taken of. */
  orderValue: Schema.NullOr(Schema.Number),
  /** What is left to invoice, less deposits not used yet. */
  mostDeposit: Schema.NullOr(Schema.Number),
  deposits: Schema.Array(OrderDeposit),
});
export type OrderDeposits = typeof OrderDeposits.Type;

/**
 * Billed and never to ship: goods billed ahead on an order line closed since, or a deposit left on
 * an order that has.
 */
export const BilledNotShipped = Schema.Struct({
  kind: Schema.Literals(["goods", "deposit"]),
  orderNo: RowId,
  lineNo: Schema.NullOr(RowId),
  customerCode: Schema.String,
  customerName: Schema.String,
  description: Schema.String,
  /** What to credit. */
  invoiceNo: InvoiceNo,
  invoiceStatus: InvoiceStatus,
  invoiceLineId: RowId,
  /** Goods billed that did not ship. */
  quantity: Schema.NullOr(Schema.Number),
  /** Before tax; null without `prices.view`. */
  goodsValue: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
});
export type BilledNotShipped = typeof BilledNotShipped.Type;

const InvoiceNos = Schema.Array(InvoiceNo).check(Schema.isMinLength(1));

/** Omitted fields stay as they are. */
export const PendingInvoiceLineChange = Schema.Struct({
  invoiceLineId: RowId,
  /**
   * Of a charge, such as the number of pallets; or fewer of a BOL's goods than were shipped, which
   * needs a `quantityReason`. More than was shipped is refused, and so is a line of goods that is
   * on no BOL.
   */
  quantity: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** Per the line's price unit; the goods and tax are worked out again. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Its rate is read from the code. */
  taxCode: Schema.optionalKey(Code),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  spaceBefore: Schema.optionalKey(Schema.Boolean),
  incomeAccount: Schema.optionalKey(Code),
});

/** In the invoice's currency; moves no stock. A charge item fills what the line leaves out. */
export const PendingInvoiceNewLine = Schema.Struct({
  chargeType: Schema.optionalKey(Code),
  /** Required, unless a charge item gives it. */
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  quantity: Positive.check(atMost("quantity")),
  /** For one; required unless the charge item has a price. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /**
   * Defaults to the charge item's, else the delivery address's or its province's, else the
   * customer's.
   */
  taxCode: Schema.optionalKey(Code),
  /** Defaults to the charge item's, else the default one. */
  incomeAccount: Schema.optionalKey(Code),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
});
export type PendingInvoiceNewLine = typeof PendingInvoiceNewLine.Type;

/**
 * For an invoice or manual invoice not issued yet; the totals are worked out again. Once issued, an
 * invoice is corrected only by a credit note.
 */
export const UpdatePendingInvoicePayload = Schema.Struct({
  invoiceNo: InvoiceNo,
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  narrative: Schema.optionalKey(Schema.String),
  lines: Schema.optionalKey(Schema.Array(PendingInvoiceLineChange)),
  /** Why goods are billed for another quantity; kept with the invoice's amendments. */
  quantityReason: Schema.optionalKey(UndoReason),
  /** After the last one. */
  addLines: Schema.optionalKey(Schema.Array(PendingInvoiceNewLine).check(Schema.isMaxLength(100))),
  /** Only ones added this way (`addedByHand`). */
  removeLineIds: Schema.optionalKey(Schema.Array(RowId)),
});
export type UpdatePendingInvoicePayload = typeof UpdatePendingInvoicePayload.Type;
export const ManualInvoiceLineDefaultsPayload = Schema.Struct({
  customerCode: AccountCode,
  partId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /** Prices as they stood then; defaults to today. */
  invoiceDate: Schema.optionalKey(IsoDate),
  /** A deliver-to price for this address wins over the customer's default list. */
  deliveryAddressId: Schema.optionalKey(RowId),
  /** Priced in this order's currency at its rate. */
  salesOrderNo: Schema.optionalKey(RowId),
});
export type ManualInvoiceLineDefaultsPayload = typeof ManualInvoiceLineDefaultsPayload.Type;

/** What a manual invoice line for a part starts from; all of it stays editable. */
export const ManualInvoiceLineDefaults = Schema.Struct({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /**
   * In the invoice's currency; null when neither the spec nor the customer has a price for the
   * quantity.
   */
  price: Schema.NullOr(Schema.Number),
  /** The order's, else the account's. */
  currencyCode: Schema.String,
  /** `break` is the spec's quantity break, `band` the customer's price list. */
  priceSource: Schema.NullOr(Schema.Literals(["break", "band"])),
  priceUnitCode: Schema.String,
  /** What one piece comes to: a price typed per MSF, ft², pound or pallet is converted by it. */
  measures: PieceMeasures,
  /** Null when the part has none: the line then needs one typed. */
  costPrice: Schema.NullOr(Schema.Number),
});
export type ManualInvoiceLineDefaults = typeof ManualInvoiceLineDefaults.Type;

/** Despatch invoices are created and cancelled by `DespatchRpcs`. */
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
  /** What a manual invoice can bill from ("Our order no."). */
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
    error: SaveRefusals,
  }),
  Rpc.make("createCreditOnAccount", {
    payload: CreateCreditOnAccountPayload,
    success: InvoiceDetail,
    error: SaveRefusals,
  }),
  Rpc.make("createDeposit", {
    payload: CreateDepositPayload,
    success: InvoiceDetail,
    error: SaveRefusals,
  }),
  /** Carries what is left of it to another open order of the same customer. */
  Rpc.make("moveDeposit", {
    payload: { invoiceNo: InvoiceNo, salesOrderNo: RowId },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("orderDeposits", {
    payload: { salesOrderNo: RowId },
    success: OrderDeposits,
    error: NotFound,
  }),
  /** To credit, oldest first. */
  Rpc.make("listBilledNotShipped", { success: Schema.Array(BilledNotShipped) }),
  /** Recorded again each time they go. */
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
   * Null takes it off. One for another customer is refused unless `otherCustomer` says the wrong
   * customer was billed.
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
   * They become final. All or none: refused while one is on a price hold (its own or its order's),
   * or misses a PO its customer requires and no reason is given.
   */
  Rpc.make("issueInvoices", {
    payload: {
      invoiceNos: InvoiceNos,
      /** For them all; omitted, each keeps its own (a despatch's date). */
      invoiceDate: Schema.optionalKey(IsoDate),
      /**
       * Issue the ones missing a PO their customer requires (`poMissing`) all the same, and why.
       */
      withoutPoReason: Schema.optionalKey(UndoReason),
    },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState]),
  }),
  /** For a price dispute; a null reason clears it. */
  Rpc.make("setInvoicePriceHold", {
    payload: { invoiceNo: InvoiceNo, reason: PriceHoldReason },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("updatePendingInvoice", {
    payload: UpdatePendingInvoicePayload,
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Accounting has posted them. `currentPeriodOnly` (OrderlineBOX's 'Only Update Where Period
   * Matches') refuses any not issued in the current period (docs/finance.md).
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
  /** They wait for posting again, with their posting reference cleared. All or none. */
  Rpc.make("undoInvoicesPosted", {
    payload: { invoiceNos: InvoiceNos, reason: UndoReason },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Accounting is given these, in a file about to be downloaded. An amendment after it sets
   * `changedSinceExport`, which only `corrected` clears, once someone has changed them in
   * QuickBooks too.
   */
  Rpc.make("markInvoicesExported", {
    payload: { invoiceNos: InvoiceNos, corrected: Schema.optionalKey(Schema.Boolean) },
    success: Schema.Array(InvoiceSummary),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Pending and manual, or a credit note accounting has not posted yet. */
  Rpc.make("voidInvoice", {
    payload: { invoiceNo: InvoiceNo, reason: Schema.NonEmptyString },
    success: InvoiceDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
