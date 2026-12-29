import { wholeListAtom } from "@/lib/paged-list";
import { invoicesKey } from "@/rpc/invoices";
import { RlOneClient } from "@/rpc-client";

/**
 * Atoms for the finance routines: the accounting calendar and period end, credit-check
 * overrides, amending issued invoices and the invoice export (docs/finance.md).
 */

export const calendarKey = "accountingCalendar";
export const creditOverridesKey = "creditOverrides";
export const amendmentsKey = (invoiceNo: number) => `invoiceAmendments:${invoiceNo}`;

/** Issuing and posting change the counts of unposted invoices per period. */
export const accountingCalendarAtom = RlOneClient.query("getAccountingCalendar", undefined, {
  reactivityKeys: [calendarKey, invoicesKey],
});

export const createAccountingYearMutation = RlOneClient.mutation("createAccountingYear");
export const updateAccountingYearMutation = RlOneClient.mutation("updateAccountingYear");
export const createNextAccountingYearMutation = RlOneClient.mutation("createNextAccountingYear");
export const closeAccountingPeriodMutation = RlOneClient.mutation("closeAccountingPeriod");

/** Read on demand (a download), so it leaves the cached screens fresh. */
export const exportInvoiceLinesLookup = RlOneClient.lookup("exportInvoiceLines");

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
