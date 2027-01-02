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
import { SaveRefusals } from "./Surprising.ts";

/** As OrderlineBOX numbers it: 2627 is the year 2026-27. */
export const AccountYearNo = Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 9999 }));
export const PeriodNo = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 13 }));

/** `weeks`: whole weeks (4-4-5, 13 x 4), as OrderlineBOX. `months`: calendar months. */
export const AccountYearStructure = Schema.Literals(["weeks", "months"]);
export type AccountYearStructure = typeof AccountYearStructure.Type;

export const AccountingPeriodStatus = Schema.Literals(["closed", "current", "future"]);

export const AccountingPeriodEvent = Schema.Struct({
  yearNo: AccountYearNo,
  periodNo: PeriodNo,
  kind: Schema.Literals(["closed", "reopened"]),
  at: Schema.Date,
  by: Schema.NullOr(Schema.String),
  /** Of a reopening; "" for a period end. */
  reason: Schema.String,
});
export type AccountingPeriodEvent = typeof AccountingPeriodEvent.Type;

export const AccountingPeriod = Schema.Struct({
  yearNo: AccountYearNo,
  periodNo: PeriodNo,
  startsOn: IsoDate,
  endsOn: IsoDate,
  /** Null for a calendar month. */
  weeks: Schema.NullOr(Schema.Int),
  status: AccountingPeriodStatus,
  /** By a period end; null for one closed when the calendar was made. */
  closedAt: Schema.NullOr(Schema.Date),
  closedBy: Schema.NullOr(Schema.String),
  /** Invoices and credit notes issued in it, not posted yet. */
  unposted: Schema.Int,
  /** Supplier invoices counted in it (`PurchaseInvoice.accountingDate`), not posted yet. */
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
  /** Until one of its periods is closed. */
  editable: Schema.Boolean,
  periods: Schema.Array(AccountingPeriod),
});
export type AccountingYear = typeof AccountingYear.Type;

export const AccountingCalendar = Schema.Struct({
  years: Schema.Array(AccountingYear),
  /** The one invoices are issued into; null until the first year is made. */
  current: Schema.NullOr(AccountingPeriod),
  /** Null when next year's calendar is not made yet. */
  next: Schema.NullOr(AccountingPeriod),
  /** What 'Update Accounting Calendar' proposes (2627 -> 2728), shaped like the year before it. */
  nextYearNo: Schema.NullOr(AccountYearNo),
  nextYear: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ yearNo: AccountYearNo, beginsOn: IsoDate, endsOn: IsoDate })),
  ),
  /** Each of these counts what is dated on or before the current period's last day. */
  pendingInCurrent: Schema.Int,
  /** Dated on or before the current period's last day, as the next. */
  unpostedInCurrent: Schema.Int,
  supplierUnpostedInCurrent: Schema.Int,
  /** The only one that can be opened again. */
  lastClosed: Schema.NullOr(AccountingPeriod),
  events: Schema.Array(AccountingPeriodEvent),
});
export type AccountingCalendar = typeof AccountingCalendar.Type;

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );

/** As staff say it: "December 2026", or its first and last day when it is no month. */
export const periodName = (period: { readonly startsOn: string; readonly endsOn: string }) => {
  const [year, month, day] = period.startsOn.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return day === 1 && period.endsOn === lastDay
    ? `${MONTHS[month - 1]} ${year}`
    : `${dateText(period.startsOn)} to ${dateText(period.endsOn)}`;
};

/** "January 2026 to November 2026", or the one. */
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
 * Whole weeks from `beginsOn`, or twelve calendar months from the first of a month. Text is why
 * not.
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
 * UTLm009. `weeks` needs `periodWeeks` and starts on any day; `months` starts on the first of a
 * month and has twelve periods.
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
 * The first year is open from `firstOpenPeriodNo` on, every period when left out; the periods
 * before it are closed, and `closes` is how many the person agreed to close: any other number is
 * refused.
 */
export const CreateAccountingYearPayload = Schema.Struct({
  ...SaveAccountingYearPayload.fields,
  firstOpenPeriodNo: Schema.optionalKey(PeriodNo),
  closes: Schema.optionalKey(Schema.Int.check(within("few"))),
});
export type CreateAccountingYearPayload = typeof CreateAccountingYearPayload.Type;

/**
 * PCKs013: issued and posted documents, one row per line. Dates are inclusive. `dateUsed` `posting`
 * reads the day they were marked posted, so only posted ones. `invoiceNos` instead names them (a
 * posting batch).
 */
export const InvoiceExportPayload = Schema.Struct({
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  dateUsed: Schema.optionalKey(Schema.Literals(["invoice", "posting"])),
  invoiceNos: Schema.optionalKey(Schema.Array(InvoiceNo).check(Schema.isMinLength(1))),
});
export type InvoiceExportPayload = typeof InvoiceExportPayload.Type;

/** `taxValue` is null without `prices.view`. */
export const InvoiceExportTax = Schema.Struct({
  name: Schema.String,
  taxValue: Schema.NullOr(Schema.Number),
});

/**
 * One invoice line with its header's values. Money on credit notes is negative here, so the file
 * adds up. Prices, goods and tax are null without `prices.view`, the cost without `costs.view`.
 */
export const InvoiceExportRow = Schema.Struct({
  invoiceNo: InvoiceNo,
  type: InvoiceType,
  status: InvoiceStatus,
  invoiceDate: IsoDate,
  /** The terms it was issued on, and the date they give; blank on credit notes. */
  paymentTerms: Schema.String,
  dueOn: Schema.NullOr(IsoDate),
  postedOn: Schema.NullOr(IsoDate),
  postingRef: Schema.String,
  periodYearNo: Schema.NullOr(Schema.Int),
  periodNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.String,
  customerName: Schema.String,
  currencyCode: Schema.String,
  /**
   * Canadian dollars per one unit of `currencyCode`, fixed when its order was entered; null in
   * Canadian dollars. QuickBooks takes it as the invoice's exchange rate.
   */
  exchangeRate: Schema.NullOr(Schema.Number),
  despatchNo: Schema.NullOr(RowId),
  creditedInvoiceNo: Schema.NullOr(RowId),
  /** A credit note not against an invoice, and the old invoice number typed on it. */
  onAccount: Schema.Boolean,
  oldInvoiceNo: Schema.String,
  narrative: Schema.String,
  lineNo: RowId,
  orderNo: Schema.NullOr(RowId),
  /** The line's, else the invoice's. */
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  isCharge: Schema.Boolean,
  /** Its quantity and goods are 0. */
  taxCredit: Schema.Boolean,
  /** "" for none. */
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
  /** Of the line's item, as it is set now; "" for none. */
  costAccount: Schema.String,
  invoiceGoods: Schema.NullOr(Schema.Number),
  invoiceTax: Schema.NullOr(Schema.Number),
  /**
   * By tax (GST, PST, HST, QST), added up across tax codes; taxes charged at 0% are left out. The
   * same on every line of the invoice.
   */
  invoiceTaxes: Schema.Array(InvoiceExportTax),
  invoiceTotal: Schema.NullOr(Schema.Number),
});
export type InvoiceExportRow = typeof InvoiceExportRow.Type;

/**
 * One tax at one rate on one tax code, in Canadian dollars. A code of two taxes has a line for
 * each, over the same sales.
 */
export const SalesTaxLine = Schema.Struct({
  /** "No tax" for lines with no tax code. */
  name: Schema.String,
  ratePct: Schema.Number,
  /** "" for lines with no tax code. */
  taxCode: Schema.String,
  taxCodeName: Schema.String,
  /** Before tax: invoiced, credited (above 0), and the one less the other. */
  invoicedGoods: Schema.Number,
  creditedGoods: Schema.Number,
  goods: Schema.Number,
  invoicedTax: Schema.Number,
  creditedTax: Schema.Number,
  tax: Schema.Number,
});
export type SalesTaxLine = typeof SalesTaxLine.Type;

/** Over every code that charges it: the figure for its return. */
export const SalesTaxTotal = Schema.Struct({
  name: Schema.String,
  /** The sales it was charged on, less credits. */
  taxable: Schema.Number,
  tax: Schema.Number,
});
export type SalesTaxTotal = typeof SalesTaxTotal.Type;

/** To suppliers, less their credit notes, in Canadian dollars. */
export const SalesTaxPaid = Schema.Struct({
  name: Schema.String,
  tax: Schema.Number,
});
export type SalesTaxPaid = typeof SalesTaxPaid.Type;

/**
 * Issued and posted invoices, less credit notes, for a filing period. A foreign-currency invoice
 * counts at its own exchange rate, rounded to the cent per tax code.
 */
export const SalesTaxSummary = Schema.Struct({
  /** By tax name, then code. */
  lines: Schema.Array(SalesTaxLine),
  /** Above 0%, by name. */
  taxes: Schema.Array(SalesTaxTotal),
  /** Before tax, less credits, taxed or not. */
  sales: Schema.Number,
  invoiceCount: Schema.Int,
  creditNoteCount: Schema.Int,
  /** Dated in the period and not issued yet: not in any figure. */
  pendingCount: Schema.Int,
  /** Foreign currency with no exchange rate, so not in any figure. */
  withoutRate: Schema.Array(InvoiceNo),
  /**
   * The tax on supplier invoices dated in the period; null without `costs.view`. Which of it can be
   * claimed back (GST and HST, not PST) is accounting's to say.
   */
  paid: Schema.NullOr(
    Schema.Struct({
      taxes: Schema.Array(SalesTaxPaid),
      invoiceCount: Schema.Int,
      /** With no tax recorded. */
      withoutTax: Schema.Int,
      /** Foreign currency with no exchange rate, so not in any figure. */
      withoutRate: Schema.Int,
    }),
  ),
});
export type SalesTaxSummary = typeof SalesTaxSummary.Type;

/**
 * The items of one style, items with no style (bought-in goods), a line that is not an item, or
 * stock that is no item. Lines that are not items have an income account only, and that stock an
 * asset and a cost account only.
 */
export const IncomeAccountFor = Schema.Literals([
  "style",
  "noStyle",
  "pallets",
  "orderCharge",
  "freight",
  /** A liability, as a rule, until the goods ship. */
  "deposits",
  "board",
  "rolls",
  "supplies",
]);
export type IncomeAccountFor = typeof IncomeAccountFor.Type;

/** Whether the rule has stock and cost of sales accounts: a line that is no item has not. */
export const keepsStock = (appliesTo: IncomeAccountFor) =>
  appliesTo !== "pallets" &&
  appliesTo !== "orderCharge" &&
  appliesTo !== "freight" &&
  appliesTo !== "deposits";
/** Whether the rule has an income account: stock that is no item has not. */
export const earnsIncome = (appliesTo: IncomeAccountFor) =>
  appliesTo !== "board" && appliesTo !== "rolls" && appliesTo !== "supplies";

/** Free text, since the ledger is in QuickBooks. */
const LedgerAccount = Schema.String.check(Schema.isMaxLength(40));

/** What a thing sold or stocked is charged to. */
export const IncomeAccountRule = Schema.Struct({
  appliesTo: IncomeAccountFor,
  /** Whatever its flute; "" unless `appliesTo` is `style`, as the description is. */
  styleNo: Schema.String,
  styleDescription: Schema.String,
  /** Null is the default income account. */
  incomeAccount: Schema.NullOr(Schema.String),
  incomeAccountName: Schema.String,
  /** False for one since retired: its lines go to the default account. */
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

/** One item or stock part with accounts of its own. */
export const ItemAccounts = Schema.Struct({
  /** For an item, its latest version's. */
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** "" for stock that is no item. */
  styleNo: Schema.String,
  /** Null or "" follows the style. */
  incomeAccount: Schema.NullOr(Schema.String),
  assetAccount: Schema.String,
  costAccount: Schema.String,
  /** The style's, or its kind of stock's. */
  styleIncomeAccount: Schema.NullOr(Schema.String),
  styleAssetAccount: Schema.String,
  styleCostAccount: Schema.String,
  /** One of its own is not what its style has. */
  differs: Schema.Boolean,
});
export type ItemAccounts = typeof ItemAccounts.Type;

/** Null or "" follows the style. */
export const SetItemAccountsPayload = Schema.Struct({
  partId: RowId,
  /** An active `income_account` code. */
  incomeAccount: Schema.NullOr(Code),
  assetAccount: LedgerAccount,
  costAccount: LedgerAccount,
});
export type SetItemAccountsPayload = typeof SetItemAccountsPayload.Type;

/** By invoice date, both days inclusive; every one without dates. */
export const ListVoidInvoicesPayload = Schema.Struct({
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
});
export type ListVoidInvoicesPayload = typeof ListVoidInvoicesPayload.Type;

/** For the auditor. */
export const VoidInvoice = Schema.Struct({
  invoiceNo: InvoiceNo,
  type: InvoiceType,
  invoiceDate: IsoDate,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** Null without `prices.view`. */
  total: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The BOL whose cancelling voided it. */
  despatchNo: Schema.NullOr(RowId),
  /** The customer had it: a credit note voided after it was issued. */
  issued: Schema.Boolean,
  reason: Schema.String,
  /** Null for one voided before RL One kept a history. */
  voidedAt: Schema.NullOr(Schema.Date),
  voidedBy: Schema.NullOr(Schema.String),
});
export type VoidInvoice = typeof VoidInvoice.Type;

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
  /** The details kept at issue, taken again (`accountDetails`). */
  "billTo",
  "shipTo",
  "paymentTerms",
  "customerTaxNumber",
  /** A credit note voided, or a posting undone. */
  "status",
]);
export type InvoiceAmendmentField = typeof InvoiceAmendmentField.Type;

export const IssuedInvoiceLineChange = Schema.Struct({
  invoiceLineId: RowId,
  /** To 2 decimals. The BOL, the order and stock keep theirs. */
  quantity: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** To 3 decimals, per `priceUnitCode` (else the line's unit). */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /**
   * Per area, weight or pallet, the price is saved as one per 1,000 pieces; refused when the part's
   * size, weight or pallet quantity is not on file.
   */
  priceUnitCode: Schema.optionalKey(Code),
  taxCode: Schema.optionalKey(Code),
  costPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  /** An active `income_account` code. */
  incomeAccount: Schema.optionalKey(Code),
});
export type IssuedInvoiceLineChange = typeof IssuedInvoiceLineChange.Type;

/**
 * PCKs025: for a document issued and not yet posted. Goods, tax and totals are worked out again. A
 * credit note's line stays within what its invoice line has left to credit, at the invoiced price
 * unless it is a price credit, and always in the invoiced unit and tax code.
 */
export const AmendIssuedInvoicePayload = Schema.Struct({
  invoiceNo: InvoiceNo,
  reason: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1)),
  customerPo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  narrative: Schema.optionalKey(Schema.String),
  invoiceDate: Schema.optionalKey(IsoDate),
  /** Take the addresses, payment terms and tax number from the customer's account as it is now. */
  accountDetails: Schema.optionalKey(Schema.Boolean),
  lines: Schema.optionalKey(Schema.Array(IssuedInvoiceLineChange)),
});
export type AmendIssuedInvoicePayload = typeof AmendIssuedInvoicePayload.Type;

/** Price values are blank without `prices.view` and cost values without `costs.view`. */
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

export const CreditOverrideKind = Schema.Literals(["order", "despatch"]);
export type CreditOverrideKind = typeof CreditOverrideKind.Type;

export const CreditOverrideStatus = Schema.Literals(["open", "used", "cancelled"]);

/**
 * PCKs017: lets one order (and the lines later added to it) or one despatch through for a customer
 * on stop. Used once.
 */
export const CreditOverride = Schema.Struct({
  id: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  creditStatus: Schema.String,
  kind: CreditOverrideKind,
  reason: Schema.String,
  status: CreditOverrideStatus,
  createdBy: Schema.String,
  createdAt: Schema.Date,
  usedAt: Schema.NullOr(Schema.Date),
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
  /** The first one also sets the current period. */
  Rpc.make("createAccountingYear", {
    payload: CreateAccountingYearPayload,
    success: AccountingCalendar,
    error: Schema.Union([ValidationFailed, InvalidState]),
  }),
  /** Only a year none of whose periods is closed yet. */
  Rpc.make("updateAccountingYear", {
    payload: SaveAccountingYearPayload,
    success: AccountingCalendar,
    error: Schema.Union([NotFound, ValidationFailed, InvalidState]),
  }),
  /** UTLm009a: shaped like the last one and starting the day after it. */
  Rpc.make("createNextAccountingYear", {
    payload: { yearNo: Schema.optionalKey(AccountYearNo) },
    success: AccountingCalendar,
    error: Schema.Union([ValidationFailed, InvalidState]),
  }),
  /** The current one. Named, so a second click closes nothing more. */
  Rpc.make("closeAccountingPeriod", {
    payload: { yearNo: AccountYearNo, periodNo: PeriodNo },
    success: AccountingCalendar,
    error: InvalidState,
  }),
  /**
   * The last closed one, current until it is closed again. Named, so a second click opens nothing
   * more. Admin only.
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
  /** For the lines `exportInvoiceLines` would give. */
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
  /** For the tax return: `from` and `to` are both counted, by invoice date. */
  Rpc.make("getSalesTaxSummary", {
    payload: { from: IsoDate, to: IsoDate },
    success: SalesTaxSummary,
    error: ValidationFailed,
  }),
  /** Every live style, then the lines that are not items. */
  Rpc.make("listIncomeAccountRules", { success: Schema.Array(IncomeAccountRule) }),
  /** For lines raised from now on. */
  Rpc.make("setIncomeAccountRule", {
    payload: SetIncomeAccountRulePayload,
    success: Schema.Array(IncomeAccountRule),
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  /** Those that differ from the style first. */
  Rpc.make("listItemAccounts", { success: Schema.Array(ItemAccounts) }),
  Rpc.make("setItemAccounts", {
    payload: SetItemAccountsPayload,
    success: Schema.Array(ItemAccounts),
    error: Schema.Union([NotFound, UnknownReference]),
  }),
  /** On the invoices dated in a range, credit notes taken off. */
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
    error: SaveRefusals,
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
