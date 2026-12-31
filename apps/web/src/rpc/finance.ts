import type { InvoiceExportPayload, IsoDate, SalesByRepPayload } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { invoicesKey } from "@/rpc/invoices";
import { purchasingKey } from "@/rpc/purchasing";
import { keys, RlOneClient } from "@/rpc-client";

/**
 * Atoms for the finance routines: the accounting calendar and period end, credit-check
 * overrides, amending issued invoices and the invoice export (docs/finance.md).
 */

export const calendarKey = "accountingCalendar";
export const creditOverridesKey = "creditOverrides";
export const amendmentsKey = (invoiceNo: number) => `invoiceAmendments:${invoiceNo}`;

/** Issuing, posting and supplier invoices change the counts of what a period has left to do. */
export const accountingCalendarAtom = RlOneClient.query("getAccountingCalendar", undefined, {
  reactivityKeys: [calendarKey, invoicesKey, purchasingKey],
});

export const createAccountingYearMutation = RlOneClient.mutation("createAccountingYear");
export const updateAccountingYearMutation = RlOneClient.mutation("updateAccountingYear");
export const createNextAccountingYearMutation = RlOneClient.mutation("createNextAccountingYear");
export const closeAccountingPeriodMutation = RlOneClient.mutation("closeAccountingPeriod");
export const reopenAccountingPeriodMutation = RlOneClient.mutation("reopenAccountingPeriod");

/** Read on demand (a download), so it leaves the cached screens fresh. */
export const exportInvoiceLinesLookup = RlOneClient.lookup("exportInvoiceLines");

/** What those lines come to by day, account and tax code, and the documents to look at first. */
export const postingTotalsAtom = (payload: InvoiceExportPayload) =>
  RlOneClient.query("getPostingTotals", payload, { reactivityKeys: [invoicesKey] });

/** What accounting was given and what of it changed since: both sides' documents. */
export const accountingExportsAtom = RlOneClient.query(
  "listAccountingExports",
  { limit: 100 },
  { reactivityKeys: [invoicesKey, purchasingKey] },
);

/** GST, PST and the other taxes charged on invoices dated in a filing period. */
export const salesTaxAtom = (from: IsoDate, to: IsoDate) =>
  RlOneClient.query(
    "getSalesTaxSummary",
    { from, to },
    {
      reactivityKeys: [invoicesKey, purchasingKey],
    },
  );

export const incomeAccountRulesKey = "incomeAccountRules";
/** Which income account each style, and each line that is not an item, is charged to. */
export const incomeAccountRulesAtom = RlOneClient.query("listIncomeAccountRules", undefined, {
  reactivityKeys: [incomeAccountRulesKey, keys.referenceCodes],
});
export const setIncomeAccountRuleAtom = RlOneClient.mutation("setIncomeAccountRule");
/** Items and stock parts with accounts of their own, those unlike their style's first. */
export const itemAccountsAtom = RlOneClient.query("listItemAccounts", undefined, {
  reactivityKeys: [incomeAccountRulesKey, keys.referenceCodes],
});
export const setItemAccountsAtom = RlOneClient.mutation("setItemAccounts");
/** Void invoice and credit note numbers dated from/to, with why. */
export const voidInvoicesAtom = (range: { readonly from?: IsoDate; readonly to?: IsoDate }) =>
  RlOneClient.query("listVoidInvoices", range, { reactivityKeys: [invoicesKey] });

/** Sales by rep changes with the invoices, a rep's name or percentage, and the words left out. */
export const commissionSettingsKey = "commissionSettings";
export const salesByRepQuery = (input: SalesByRepPayload) =>
  RlOneClient.query("salesByRep", input, {
    reactivityKeys: [invoicesKey, keys.referenceCodes, commissionSettingsKey],
  });
export const commissionSettingsAtom = RlOneClient.query("getCommissionSettings", undefined, {
  reactivityKeys: [commissionSettingsKey],
});
export const setCommissionSettingsMutation = RlOneClient.mutation("setCommissionSettings");

export const amendIssuedInvoiceMutation = RlOneClient.mutation("amendIssuedInvoice");
export const invoiceAmendmentsAtom = (invoiceNo: number) =>
  RlOneClient.query(
    "listInvoiceAmendments",
    { invoiceNo },
    { reactivityKeys: [invoicesKey, amendmentsKey(invoiceNo)] },
  );

export const creditOverridesAtom = (customerCode?: string) =>
  wholeListAtom("pageCreditOverrides", customerCode ? { customerCode } : {}, {
    reactivityKeys: [creditOverridesKey],
    rowKey: (override) => override.id,
  });

/** The customer's unused overrides, for order entry and despatch. */
export const openCreditOverridesAtom = (customerCode: string) =>
  RlOneClient.query(
    "listCreditOverrides",
    { customerCode, status: "open" },
    { reactivityKeys: [creditOverridesKey] },
  );

export const createCreditOverrideMutation = RlOneClient.mutation("createCreditOverride");
export const cancelCreditOverrideMutation = RlOneClient.mutation("cancelCreditOverride");

/** "04/2627", as OrderlineBOX writes a period. */
export const periodLabel = (yearNo: number, periodNo: number) =>
  `${String(periodNo).padStart(2, "0")}/${yearNo}`;
