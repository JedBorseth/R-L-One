import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  dateText,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  PageRequest,
  Paging,
  RowId,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { InvoiceDetail, InvoiceNo, InvoiceStatus, InvoiceType } from "./Invoice.ts";
import { AccountingExport, PostingTotals } from "./PostingTotals.ts";
import { CommissionSettings, SalesByRep, SalesByRepPayload } from "./SalesByRep.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Finance routines: the accounting calendar and period end (UTLm009, UTLm009a, SOPs010),
 * the invoice export file (PCKs013), amending issued invoices (PCKs025) and credit-check
 * overrides (PCKs017). docs/finance.md describes them.
 */

// ---- Accounting calendar --------------------------------------------------------------------

/** An account year as OrderlineBOX numbers it: 2627 is the year 2026-27. */
export const AccountYearNo = Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 9999 }));
export const PeriodNo = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 13 }));

/** `weeks`: periods of whole weeks (4-4-5, 13 x 4), as OrderlineBOX. `months`: calendar months. */
export const AccountYearStructure = Schema.Literals(["weeks", "months"]);
export type AccountYearStructure = typeof AccountYearStructure.Type;

/** `closed` before the current period, `current` the open one, `future` after it. */
export const AccountingPeriodStatus = Schema.Literals(["closed", "current", "future"]);
export type AccountingPeriodStatus = typeof AccountingPeriodStatus.Type;

/** A period end, or an Admin opening the period again (`reopenAccountingPeriod`). */
export const AccountingPeriodEvent = Schema.Struct({
  yearNo: AccountYearNo,
  periodNo: PeriodNo,
  kind: Schema.Literals(["closed", "reopened"]),
  at: Schema.Date,
  by: Schema.NullOr(Schema.String),
  /** Why it was opened again; "" for a period end. */
  reason: Schema.String,
});
export type AccountingPeriodEvent = typeof AccountingPeriodEvent.Type;

export const AccountingPeriod = Schema.Struct({
  yearNo: AccountYearNo,
  periodNo: PeriodNo,
  startsOn: IsoDate,
  endsOn: IsoDate,
  /** Weeks in the period; null for a calendar month. */
  weeks: Schema.NullOr(Schema.Int),
  status: AccountingPeriodStatus,
  /** Set when a period end closed it; null for one closed when the calendar was made. */
  closedAt: Schema.NullOr(Schema.Date),
  closedBy: Schema.NullOr(Schema.String),
  /** Invoices and credit notes issued in the period that are not posted yet. */
  unposted: Schema.Int,
  /** Supplier invoices counted in the period (`PurchaseInvoice.accountingDate`), not posted yet. */
  supplierUnposted: Schema.Int,
});
export type AccountingPeriod = typeof AccountingPeriod.Type;

export const AccountingYear = Schema.Struct({
  yearNo: AccountYearNo,
  structure: AccountYearStructure,
  beginsOn: IsoDate,
  endsOn: IsoDate,
  /** OrderlineBOX 'Calendar Year/Week Number For Week 1'; null for months. */
  week1Year: Schema.NullOr(Schema.Int),
  week1No: Schema.NullOr(Schema.Int),
  /** True until one of its periods is closed. */
  editable: Schema.Boolean,
  periods: Schema.Array(AccountingPeriod),
});
export type AccountingYear = typeof AccountingYear.Type;

export const AccountingCalendar = Schema.Struct({
  /** Oldest first. */
  years: Schema.Array(AccountingYear),
  /** The open period invoices are issued into; null until the first year is made. */
  current: Schema.NullOr(AccountingPeriod),
  /** The period a period end moves to; null when next year's calendar is not made yet. */
  next: Schema.NullOr(AccountingPeriod),
  /** What 'Update Accounting Calendar' proposes for the next year (2627 -> 2728). */
  nextYearNo: Schema.NullOr(AccountYearNo),
  /** That year's first day and last, shaped like the year before it: asked before it is made. */
  nextYear: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ yearNo: AccountYearNo, beginsOn: IsoDate, endsOn: IsoDate })),
  ),
  /** Pending (not yet issued) invoices dated on or before the current period's last day. */
  pendingInCurrent: Schema.Int,
  /** Issued, not posted yet, dated on or before the current period's last day. */
  unpostedInCurrent: Schema.Int,
  /** Supplier invoices not posted yet, dated on or before the current period's last day. */
  supplierUnpostedInCurrent: Schema.Int,
  /** The last closed period: the only one that can be opened again. */
  lastClosed: Schema.NullOr(AccountingPeriod),
  /** Period ends and reopenings, newest first. */
  events: Schema.Array(AccountingPeriodEvent),
});
export type AccountingCalendar = typeof AccountingCalendar.Type;

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );

/** A period as staff say it: "December 2026", or its first and last day when it is no month. */
export const periodName = (period: { readonly startsOn: string; readonly endsOn: string }) => {
  const [year, month, day] = period.startsOn.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return day === 1 && period.endsOn === lastDay
    ? `${MONTHS[month - 1]} ${year}`
    : `${dateText(period.startsOn)} to ${dateText(period.endsOn)}`;
};

/** Periods in a row: "January 2026 to November 2026", or the one. */
export const periodSpan = (
  periods: ReadonlyArray<{ readonly startsOn: string; readonly endsOn: string }>,
) => {
  const [first, last] = [periods[0], periods.at(-1)];
  if (first === undefined || last === undefined) return "";
  if (first === last) return periodName(first);
  const [from, to] = [periodName(first), periodName(last)];
  return from.includes("/") || to.includes("/")
    ? `${dateText(first.startsOn)} to ${dateText(last.endsOn)}`
    : `${from} to ${to}`;
};

/** A period's first and last day, worked out from the year's shape. */
export interface PlannedPeriod {
  readonly periodNo: number;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly weeks: number | null;
}

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);
const plusDays = (iso: string, days: number) => {
  const date = toDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
};
const plusMonths = (iso: string, months: number) => {
  const date = toDate(iso);
  return toIso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)));
};

/**
 * The periods of an account year: whole weeks from `beginsOn` (each period's weeks in
 * turn), or twelve calendar months from the first of a month.
 */
export const planPeriods = (
  structure: AccountYearStructure,
  beginsOn: string,
  periodWeeks: ReadonlyArray<number> | undefined,
): ReadonlyArray<PlannedPeriod> | string => {
  if (structure === "months") {
    if (periodWeeks !== undefined) return "A year of calendar months has no weeks per period";
    if (!beginsOn.endsWith("-01")) return "A year of calendar months begins on the 1st of a month";
    return Array.from({ length: 12 }, (_, i) => ({
      periodNo: i + 1,
      startsOn: plusMonths(beginsOn, i),
      endsOn: plusDays(plusMonths(beginsOn, i + 1), -1),
      weeks: null,
    }));
  }
  if (periodWeeks === undefined || periodWeeks.length === 0) {
    return "Give the number of weeks in each period";
  }
  const total = periodWeeks.reduce((sum, w) => sum + w, 0);
  if (total > 53) return `The periods add up to ${total} weeks; a year has at most 53`;
  let start = beginsOn;
  return periodWeeks.map((weeks, i) => {
    const period = {
      periodNo: i + 1,
      startsOn: start,
      endsOn: plusDays(start, weeks * 7 - 1),
      weeks,
    };
    start = plusDays(start, weeks * 7);
    return period;
  });
};

const ReopenReason = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(500),
);

const Weeks = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 53 }));

/**
 * UTLm009: an account year. `weeks` needs `periodWeeks` (up to 13 periods, adding up to the
 * weeks in the year) and starts on any day; `months` starts on the first of a month and has
 * twelve periods.
 */
export const SaveAccountingYearPayload = Schema.Struct({
  yearNo: AccountYearNo,
  structure: AccountYearStructure,
  beginsOn: IsoDate,
  periodWeeks: Schema.optionalKey(
    Schema.Array(Weeks).check(Schema.isMinLength(1), Schema.isMaxLength(13)),
  ),
  week1Year: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1900, maximum: 2999 })),
  ),
  week1No: Schema.optionalKey(Weeks),
});
export type SaveAccountingYearPayload = typeof SaveAccountingYearPayload.Type;

/**
 * A new year. The first one is open from `firstOpenPeriodNo` on, every period when left out; the
 * periods before it are closed, and `closes` says how many the person agreed to close. A save
 * that would close any other number is refused, naming them.
 */
export const CreateAccountingYearPayload = Schema.Struct({
  ...SaveAccountingYearPayload.fields,
  firstOpenPeriodNo: Schema.optionalKey(PeriodNo),
  closes: Schema.optionalKey(Schema.Int.check(within("few"))),
});
export type CreateAccountingYearPayload = typeof CreateAccountingYearPayload.Type;

// ---- Invoice export --------------------------------------------------------------------------

/**
 * PCKs013: issued and posted invoices and credit notes, one row per line. Dates are
 * inclusive. `dateUsed` `posting` reads the day they were marked posted, so only posted ones.
 * `invoiceNos` instead names the documents (a posting batch).
 */
export const InvoiceExportPayload = Schema.Struct({
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  dateUsed: Schema.optionalKey(Schema.Literals(["invoice", "posting"])),
  invoiceNos: Schema.optionalKey(Schema.Array(InvoiceNo).check(Schema.isMinLength(1))),
});
export type InvoiceExportPayload = typeof InvoiceExportPayload.Type;

/** One tax of an exported invoice: "GST" and its amount (null without `prices.view`). */
export const InvoiceExportTax = Schema.Struct({
  name: Schema.String,
  taxValue: Schema.NullOr(Schema.Number),
});
export type InvoiceExportTax = typeof InvoiceExportTax.Type;

/**
 * One invoice line with its header's values. Money on credit notes is negative here, so the
 * file adds up. Prices, goods and tax are null without `prices.view`, the cost without
 * `costs.view`.
 */
export const InvoiceExportRow = Schema.Struct({
  invoiceNo: InvoiceNo,
  type: InvoiceType,
  status: InvoiceStatus,
  invoiceDate: IsoDate,
  /** The payment terms it was issued on, and the date they give; blank on credit notes. */
  paymentTerms: Schema.String,
  dueOn: Schema.NullOr(IsoDate),
  postedOn: Schema.NullOr(IsoDate),
  postingRef: Schema.String,
  periodYearNo: Schema.NullOr(Schema.Int),
  periodNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The invoice's currency: every amount on the row is in it. */
  currencyCode: Schema.String,
  /**
   * Canadian dollars per one unit of `currencyCode`, the rate its order was entered at; null
   * in Canadian dollars. QuickBooks takes it as the invoice's exchange rate.
   */
  exchangeRate: Schema.NullOr(Schema.Number),
  despatchNo: Schema.NullOr(RowId),
  creditedInvoiceNo: Schema.NullOr(RowId),
  /** A credit note not against an invoice, and the old invoice number typed on it ("" for none). */
  onAccount: Schema.Boolean,
  oldInvoiceNo: Schema.String,
  narrative: Schema.String,
  lineNo: RowId,
  orderNo: Schema.NullOr(RowId),
  /** The line's customer PO, else the invoice's. */
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  isCharge: Schema.Boolean,
  /** A credit note line of tax alone: its quantity and goods are 0. */
  taxCredit: Schema.Boolean,
  /** The income account the line is charged to, and its description; "" for none. */
  incomeAccount: Schema.String,
  incomeAccountName: Schema.String,
  quantity: Schema.Number,
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  goodsValue: Schema.NullOr(Schema.Number),
  taxCode: Schema.String,
  taxRatePct: Schema.Number,
  taxValue: Schema.NullOr(Schema.Number),
  costPrice: Schema.NullOr(Schema.Number),
  /** The cost of sales account of the line's item, as it is set now; "" for none. */
  costAccount: Schema.String,
  invoiceGoods: Schema.NullOr(Schema.Number),
  invoiceTax: Schema.NullOr(Schema.Number),
  /**
   * The invoice's tax by tax (GST, PST, HST, QST), as its printed summary splits it, added up
   * across tax codes; taxes charged at 0% are left out. The same on every line of the invoice.
   */
  invoiceTaxes: Schema.Array(InvoiceExportTax),
  invoiceTotal: Schema.NullOr(Schema.Number),
});
export type InvoiceExportRow = typeof InvoiceExportRow.Type;

// ---- Sales tax -------------------------------------------------------------------------------

/** The day `from` to the day `to`, both counted, by invoice date. */
export const SalesTaxPayload = Schema.Struct({ from: IsoDate, to: IsoDate });

/**
 * One tax at one rate on one tax code: GST 5% on code GP. All in Canadian dollars. A code of two
 * taxes has a line for each, over the same sales.
 */
export const SalesTaxLine = Schema.Struct({
  /** "GST", "PST"; "No tax" for lines with no tax code. */
  name: Schema.String,
  ratePct: Schema.Number,
  /** "" for lines with no tax code. */
  taxCode: Schema.String,
  taxCodeName: Schema.String,
  /** Goods and charges before tax: invoiced, credited (above 0), and invoiced less credited. */
  invoicedGoods: Schema.Number,
  creditedGoods: Schema.Number,
  goods: Schema.Number,
  invoicedTax: Schema.Number,
  creditedTax: Schema.Number,
  tax: Schema.Number,
});
export type SalesTaxLine = typeof SalesTaxLine.Type;

/** One tax over every code that charges it: the figure for its return. */
export const SalesTaxTotal = Schema.Struct({
  name: Schema.String,
  /** The sales it was charged on, less credits. */
  taxable: Schema.Number,
  tax: Schema.Number,
});
export type SalesTaxTotal = typeof SalesTaxTotal.Type;

/** One tax paid to suppliers, less their credit notes, in Canadian dollars. */
export const SalesTaxPaid = Schema.Struct({
  /** "GST", "PST": as on the sales side. */
  name: Schema.String,
  tax: Schema.Number,
});
export type SalesTaxPaid = typeof SalesTaxPaid.Type;

/**
 * The tax charged on issued and posted invoices, less credit notes, for a filing period. Each
 * invoice counts once however many lines it has, its tax split as its printed summary is. A
 * foreign-currency invoice counts at its own exchange rate, rounded to the cent per tax code.
 */
export const SalesTaxSummary = Schema.Struct({
  /** By tax name, then code. */
  lines: Schema.Array(SalesTaxLine),
  /** Taxes charged above 0%, by name. */
  taxes: Schema.Array(SalesTaxTotal),
  /** Every sale before tax, less credits, taxed or not. */
  sales: Schema.Number,
  invoiceCount: Schema.Int,
  creditNoteCount: Schema.Int,
  /** Invoices and credit notes dated in the period not issued yet: not in any figure. */
  pendingCount: Schema.Int,
  /** Foreign-currency documents with no exchange rate, so not in any figure. */
  withoutRate: Schema.Array(InvoiceNo),
  /**
   * The tax on supplier invoices dated in the period, by name; null for staff without
   * `costs.view`. Which of it can be claimed back (GST and HST, not PST) is accounting's to say.
   */
  paid: Schema.NullOr(
    Schema.Struct({
      taxes: Schema.Array(SalesTaxPaid),
      invoiceCount: Schema.Int,
      /** Supplier invoices in the period with no tax recorded. */
      withoutTax: Schema.Int,
      /** Foreign-currency ones with tax and no exchange rate, so not in any figure. */
      withoutRate: Schema.Int,
    }),
  ),
});
export type SalesTaxSummary = typeof SalesTaxSummary.Type;

// ---- Which accounts a line and its stock get --------------------------------------------------

/**
 * What a rule covers: the items of one style, items with no style (bought-in goods), a line that
 * is not an item (pallets, an order's charges, freight, a deposit), or stock that is no item (board, rolls,
 * other supplies). The lines that are not items have an income account only, and that stock an
 * asset and a cost account only.
 */
export const IncomeAccountFor = Schema.Literals([
  "style",
  "noStyle",
  "pallets",
  "orderCharge",
  "freight",
  /** A deposit, and the line that takes it off: a liability, as a rule, until the goods ship. */
  "deposits",
  "board",
  "rolls",
  "supplies",
]);
export type IncomeAccountFor = typeof IncomeAccountFor.Type;

/** What a rule's stock and cost of sales accounts cover: not a line that is no item. */
export const keepsStock = (appliesTo: IncomeAccountFor) =>
  appliesTo !== "pallets" &&
  appliesTo !== "orderCharge" &&
  appliesTo !== "freight" &&
  appliesTo !== "deposits";
/** What a rule's income account covers: not stock that is no item. */
export const earnsIncome = (appliesTo: IncomeAccountFor) =>
  appliesTo !== "board" && appliesTo !== "rolls" && appliesTo !== "supplies";

/** An account as accounting numbers it: free text, since the ledger is in QuickBooks. */
const LedgerAccount = Schema.String.check(Schema.isMaxLength(40));

/** One thing sold or stocked, and the accounts it is charged to. */
export const IncomeAccountRule = Schema.Struct({
  appliesTo: IncomeAccountFor,
  /** The style number, whatever its flute; "" unless `appliesTo` is `style`. */
  styleNo: Schema.String,
  /** The style's description; "" unless `appliesTo` is `style`. */
  styleDescription: Schema.String,
  /** Null: the default income account. */
  incomeAccount: Schema.NullOr(Schema.String),
  incomeAccountName: Schema.String,
  /** False for an account since retired: its lines go to the default account. */
  accountActive: Schema.Boolean,
  /** What its stock is held in, and what it is charged to once sold; "" for none. */
  assetAccount: Schema.String,
  costAccount: Schema.String,
});
export type IncomeAccountRule = typeof IncomeAccountRule.Type;

export const SetIncomeAccountRulePayload = Schema.Struct({
  appliesTo: IncomeAccountFor,
  /** Required for `style`. */
  styleNo: Schema.optionalKey(Schema.String),
  /** An active `income_account` code; null goes back to the default account. */
  incomeAccount: Schema.optionalKey(Schema.NullOr(Code)),
  /** "" clears it. */
  assetAccount: Schema.optionalKey(LedgerAccount),
  costAccount: Schema.optionalKey(LedgerAccount),
});
export type SetIncomeAccountRulePayload = typeof SetIncomeAccountRulePayload.Type;

/** The accounts of one item or stock part that has its own, beside its style's. */
export const ItemAccounts = Schema.Struct({
  /** The stock part; for an item, its latest version's. */
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** Its style; "" for stock that is no item. */
  styleNo: Schema.String,
  /** Its own accounts: null or "" follows the style. */
  incomeAccount: Schema.NullOr(Schema.String),
  assetAccount: Schema.String,
  costAccount: Schema.String,
  /** The style's, or its kind of stock's. */
  styleIncomeAccount: Schema.NullOr(Schema.String),
  styleAssetAccount: Schema.String,
  styleCostAccount: Schema.String,
  /** One of its own is not the one its style has. */
  differs: Schema.Boolean,
});
export type ItemAccounts = typeof ItemAccounts.Type;

/** An item's own accounts; null or "" follows its style, and all three so takes them off. */
export const SetItemAccountsPayload = Schema.Struct({
  partId: RowId,
  /** An active `income_account` code. */
  incomeAccount: Schema.NullOr(Code),
  assetAccount: LedgerAccount,
  costAccount: LedgerAccount,
});
export type SetItemAccountsPayload = typeof SetItemAccountsPayload.Type;

/** Void numbers, by invoice date (both days inclusive); every one without dates. */
export const ListVoidInvoicesPayload = Schema.Struct({
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
});
export type ListVoidInvoicesPayload = typeof ListVoidInvoicesPayload.Type;

/** A void invoice or credit note number and why it is void, for the auditor. */
export const VoidInvoice = Schema.Struct({
  invoiceNo: InvoiceNo,
  type: InvoiceType,
  invoiceDate: IsoDate,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** What it came to, in `currencyCode`; null without `prices.view`. */
  total: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The BOL whose cancelling voided a shipment invoice. */
  despatchNo: Schema.NullOr(RowId),
  /** Whether the customer had it: a credit note voided after it was issued. */
  issued: Schema.Boolean,
  reason: Schema.String,
  /** Null for one voided before RL One kept a history. */
  voidedAt: Schema.NullOr(Schema.Date),
  voidedBy: Schema.NullOr(Schema.String),
});
export type VoidInvoice = typeof VoidInvoice.Type;

// ---- Amending issued invoices ----------------------------------------------------------------

export const InvoiceAmendmentField = Schema.Literals([
  "customerPo",
  "narrative",
  "invoiceDate",
  "quantity",
  "price",
  "priceUnit",
  "taxCode",
  "costPrice",
  "incomeAccount",
  /** The account's details kept at issue, taken again (`accountDetails`). */
  "billTo",
  "shipTo",
  "paymentTerms",
  "customerTaxNumber",
  /** An issued credit note voided, or a posting undone. */
  "status",
]);
export type InvoiceAmendmentField = typeof InvoiceAmendmentField.Type;

/** A change to one line of an issued invoice; omitted fields stay as they are. */
export const IssuedInvoiceLineChange = Schema.Struct({
  invoiceLineId: RowId,
  /** The quantity billed, to 2 decimals. The BOL, the order and stock keep theirs. */
  quantity: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** To 3 decimals, per `priceUnitCode` (else the line's unit). */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /**
   * Per area, weight or pallet, the price is saved as one per 1,000 pieces from the part's
   * size, weight or pallet quantity; refused when that is not on file.
   */
  priceUnitCode: Schema.optionalKey(Code),
  taxCode: Schema.optionalKey(Code),
  costPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  /** The income account the line is charged to (an active `income_account` code). */
  incomeAccount: Schema.optionalKey(Code),
});
export type IssuedInvoiceLineChange = typeof IssuedInvoiceLineChange.Type;

/**
 * PCKs025: amend an issued (not yet posted) invoice, manual invoice or credit note. Every value
 * that changes is recorded with the reason and who changed it; goods, tax and totals are worked
 * out again. A posted invoice is corrected by a credit note. A credit note's line stays within
 * what its invoice line has left to credit, at the invoiced price unless it is a price credit,
 * and always in the invoiced unit and tax code.
 */
export const AmendIssuedInvoicePayload = Schema.Struct({
  invoiceNo: InvoiceNo,
  reason: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1)),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  narrative: Schema.optionalKey(Schema.String),
  invoiceDate: Schema.optionalKey(IsoDate),
  /**
   * Take the billing and delivery address, payment terms and tax number from the customer's
   * account as it is now, in place of the ones kept when it was issued.
   */
  accountDetails: Schema.optionalKey(Schema.Boolean),
  lines: Schema.optionalKey(Schema.Array(IssuedInvoiceLineChange)),
});
export type AmendIssuedInvoicePayload = typeof AmendIssuedInvoicePayload.Type;

/**
 * One value changed on an issued invoice. Price values are blank without `prices.view` and
 * cost values without `costs.view`.
 */
export const InvoiceAmendment = Schema.Struct({
  id: RowId,
  invoiceLineId: Schema.NullOr(RowId),
  lineNo: Schema.NullOr(Schema.Int),
  field: InvoiceAmendmentField,
  oldValue: Schema.String,
  newValue: Schema.String,
  reason: Schema.String,
  amendedBy: Schema.String,
  amendedAt: Schema.Date,
});
export type InvoiceAmendment = typeof InvoiceAmendment.Type;

// ---- Credit-check overrides ------------------------------------------------------------------

export const CreditOverrideKind = Schema.Literals(["order", "despatch"]);
export type CreditOverrideKind = typeof CreditOverrideKind.Type;

export const CreditOverrideStatus = Schema.Literals(["open", "used", "cancelled"]);
export type CreditOverrideStatus = typeof CreditOverrideStatus.Type;

/**
 * PCKs017: lets one sales order (and the lines later added to it) or one despatch through
 * for a customer on stop. Used once; the order or BOL it let through is kept with it.
 */
export const CreditOverride = Schema.Struct({
  id: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The customer's credit status now. */
  creditStatus: Schema.String,
  kind: CreditOverrideKind,
  reason: Schema.String,
  status: CreditOverrideStatus,
  createdBy: Schema.String,
  createdAt: Schema.Date,
  usedAt: Schema.NullOr(Schema.Date),
  /** The sales order or BOL it let through. */
  usedRef: Schema.NullOr(Schema.Int),
  cancelledAt: Schema.NullOr(Schema.Date),
  cancelledBy: Schema.NullOr(Schema.String),
});
export type CreditOverride = typeof CreditOverride.Type;

export const ListCreditOverridesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(CreditOverrideStatus),
});
export type ListCreditOverridesPayload = typeof ListCreditOverridesPayload.Type;

export const CreateCreditOverridePayload = Schema.Struct({
  customerCode: AccountCode,
  kind: CreditOverrideKind,
  reason: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1)),
});
export type CreateCreditOverridePayload = typeof CreateCreditOverridePayload.Type;

export class FinanceRpcs extends RpcGroup.make(
  Rpc.make("getAccountingCalendar", { success: AccountingCalendar }),
  /** UTLm009: make an account year. The first one also sets the current period. */
  Rpc.make("createAccountingYear", {
    payload: CreateAccountingYearPayload,
    success: AccountingCalendar,
    error: Schema.Union([ValidationFailed, InvalidState]),
  }),
  /** UTLm009: change a year none of whose periods is closed yet. */
  Rpc.make("updateAccountingYear", {
    payload: SaveAccountingYearPayload,
    success: AccountingCalendar,
    error: Schema.Union([NotFound, ValidationFailed, InvalidState]),
  }),
  /** UTLm009a: the next year, shaped like the last one and starting the day after it. */
  Rpc.make("createNextAccountingYear", {
    payload: { yearNo: Schema.optionalKey(AccountYearNo) },
    success: AccountingCalendar,
    error: Schema.Union([ValidationFailed, InvalidState]),
  }),
  /** SOPs010: close the current period (named, so a second click closes nothing more). */
  Rpc.make("closeAccountingPeriod", {
    payload: { yearNo: AccountYearNo, periodNo: PeriodNo },
    success: AccountingCalendar,
    error: InvalidState,
  }),
  /**
   * Open the last closed period again (named, so a second click opens nothing more): it is the
   * current one until it is closed again. Admin only; the reason is kept with who and when.
   */
  Rpc.make("reopenAccountingPeriod", {
    payload: { yearNo: AccountYearNo, periodNo: PeriodNo, reason: ReopenReason },
    success: AccountingCalendar,
    error: InvalidState,
  }),
  Rpc.make("exportInvoiceLines", {
    payload: InvoiceExportPayload,
    success: Schema.Array(InvoiceExportRow),
    error: ValidationFailed,
  }),
  /** Control totals for the lines `exportInvoiceLines` would give. */
  Rpc.make("getPostingTotals", {
    payload: InvoiceExportPayload,
    success: PostingTotals,
    error: ValidationFailed,
  }),
  /** What accounting was given, newest first, with what in each changed since. */
  Rpc.make("listAccountingExports", {
    payload: { ...Paging },
    success: Schema.Array(AccountingExport),
  }),
  /** GST, PST and the other taxes charged in a filing period, for the tax return. */
  Rpc.make("getSalesTaxSummary", {
    payload: SalesTaxPayload,
    success: SalesTaxSummary,
    error: ValidationFailed,
  }),
  /** Every live style, then the lines that are not items, each with its income account. */
  Rpc.make("listIncomeAccountRules", { success: Schema.Array(IncomeAccountRule) }),
  /** Lines raised from now on go to it; lines already on invoices keep theirs. */
  Rpc.make("setIncomeAccountRule", {
    payload: SetIncomeAccountRulePayload,
    success: Schema.Array(IncomeAccountRule),
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  /** Items and stock parts with accounts of their own, those that differ from the style first. */
  Rpc.make("listItemAccounts", { success: Schema.Array(ItemAccounts) }),
  Rpc.make("setItemAccounts", {
    payload: SetItemAccountsPayload,
    success: Schema.Array(ItemAccounts),
    error: Schema.Union([NotFound, UnknownReference]),
  }),
  /** What each rep sold on the invoices dated in a range, credit notes taken off. */
  Rpc.make("salesByRep", {
    payload: SalesByRepPayload,
    success: SalesByRep,
    error: ValidationFailed,
  }),
  Rpc.make("getCommissionSettings", { success: CommissionSettings }),
  Rpc.make("setCommissionSettings", {
    payload: CommissionSettings,
    success: CommissionSettings,
  }),
  /** Lowest number first. */
  Rpc.make("listVoidInvoices", {
    payload: ListVoidInvoicesPayload,
    success: Schema.Array(VoidInvoice),
  }),
  Rpc.make("amendIssuedInvoice", {
    payload: AmendIssuedInvoicePayload,
    success: InvoiceDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
    ]),
  }),
  Rpc.make("listInvoiceAmendments", {
    payload: { invoiceNo: InvoiceNo },
    success: Schema.Array(InvoiceAmendment),
    error: NotFound,
  }),
  Rpc.make("listCreditOverrides", {
    payload: ListCreditOverridesPayload,
    success: Schema.Array(CreditOverride),
  }),
  /** `listCreditOverrides` a page at a time, with no cap. */
  Rpc.make("pageCreditOverrides", {
    payload: { ...ListCreditOverridesPayload.fields, ...PageRequest },
    success: ListPage(CreditOverride),
  }),
  Rpc.make("createCreditOverride", {
    payload: CreateCreditOverridePayload,
    success: CreditOverride,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("cancelCreditOverride", {
    payload: { id: RowId },
    success: CreditOverride,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
