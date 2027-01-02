import type { IsoDate, PurchaseInvoiceStatus, PurchaseInvoiceType } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { editedCodesQuery, filled, queriesOf, RlOneClient } from "@/rpc-client";
import { purchasingKey } from "./purchasing";

const query = queriesOf(purchasingKey);

/**
 * Supplier returns (PCKt001err, PCKp062) and supplier invoice matching (PCKt017, PCKp066).
 * Both refetch with every purchasing query: a return changes the PO line, an invoice the
 * order book's invoice columns.
 */

export const supplierReturnsAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly grnNo?: number | undefined;
  readonly returnedFrom?: IsoDate | undefined;
  readonly returnedTo?: IsoDate | undefined;
  /** False leaves out returns cancelled as mistakes. */
  readonly cancelled?: boolean | undefined;
}) => query("listSupplierReturns", { ...filled(filter), limit: 2000 });

export const returnToSupplierAtom = RlOneClient.mutation("returnToSupplier");
export const cancelSupplierReturnAtom = RlOneClient.mutation("cancelSupplierReturn");

/** One supplier's receipts a supplier invoice can be matched to. */
export const unallocatedReceiptsAtom = (filter: { readonly supplierCode: string }) =>
  query("listUnallocatedReceipts", { supplierCode: filter.supplierCode, limit: 5000 });

/** Goods received and not invoiced as at a day, with totals that cover every line. */
export const receivedNotInvoicedAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) => query("receivedNotInvoiced", filled(filter));

/** Goods billed and not received as at a day: not come yet, or sent back and not credited. */
export const billedNotReceivedAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) => query("billedNotReceived", filled(filter));

/** What suppliers billed off the PO price, and their extra charges. */
export const purchaseVariancesAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly invoicedFrom?: IsoDate | undefined;
  readonly invoicedTo?: IsoDate | undefined;
}) => query("listPurchaseVariances", purchaseInvoicesPayload(filter));

export interface PurchaseInvoicesFilter {
  readonly supplierCode?: string | undefined;
  readonly type?: PurchaseInvoiceType | undefined;
  readonly status?: PurchaseInvoiceStatus | undefined;
  readonly search?: string | undefined;
  readonly invoicedFrom?: IsoDate | undefined;
  readonly invoicedTo?: IsoDate | undefined;
  /** Due on or before this day. */
  readonly dueBy?: IsoDate | undefined;
  /** Only those changed since accounting was given them. */
  readonly changedSinceExport?: boolean | undefined;
}
export const purchaseInvoicesPayload = (filter: PurchaseInvoicesFilter) =>
  filled({
    ...filter,
    search: filter.search?.trim(),
    changedSinceExport: filter.changedSinceExport || undefined,
  });

/** One supplier's invoices with a number like the one typed, to warn it is already in. */
export const purchaseInvoicesAtom = (filter: PurchaseInvoicesFilter) =>
  query("listPurchaseInvoices", purchaseInvoicesPayload(filter));

/** Every invoice that matches, a page at a time. */
export const purchaseInvoicesList = (filter: PurchaseInvoicesFilter) =>
  pagedQuery("pagePurchaseInvoices", purchaseInvoicesPayload(filter), {
    reactivityKeys: [purchasingKey],
    rowKey: (invoice) => invoice.id,
  });

/** What every invoice that matches comes to, by currency. */
export const purchaseInvoiceTotalsAtom = (filter: PurchaseInvoicesFilter) =>
  query("purchaseInvoiceTotals", purchaseInvoicesPayload(filter));

/** What the invoices that match come to by day, account and tax code, and what to look at. */
export const supplierPostingTotalsAtom = (filter: PurchaseInvoicesFilter) =>
  query("getSupplierPostingTotals", purchaseInvoicesPayload(filter));

/** Charges on purchase orders no supplier invoice bills yet. */
export const unbilledPurchaseChargesAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) => query("listUnbilledPurchaseCharges", filled(filter));

/** Purchase orders with charges on them, and what their goods cost to land. */
export const landedCostsAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly poNo?: number | undefined;
  readonly orderedFrom?: IsoDate | undefined;
  readonly orderedTo?: IsoDate | undefined;
}) => query("listLandedCosts", filled(filter));

/** Read on demand (a download), so it leaves the cached screens fresh. */
export const exportPurchaseInvoiceLinesLookup = RlOneClient.lookup("exportPurchaseInvoiceLines");

export const purchaseInvoiceAtom = (id: number) => query("getPurchaseInvoice", { id });

/** What suppliers bill besides goods, each with its expense account (Setup > Codes). */
export const supplierChargesAtom = editedCodesQuery("supplier_charge");

export const allocatePurchaseInvoiceAtom = RlOneClient.mutation("allocatePurchaseInvoice");
export const recordSupplierCreditAtom = RlOneClient.mutation("recordSupplierCredit");
export const updatePurchaseInvoiceAtom = RlOneClient.mutation("updatePurchaseInvoice");
export const removePurchaseInvoiceLineAtom = RlOneClient.mutation("removePurchaseInvoiceLine");
export const markPurchaseInvoicesPostedAtom = RlOneClient.mutation("markPurchaseInvoicesPosted");
export const markPurchaseInvoicesExportedAtom = RlOneClient.mutation(
  "markPurchaseInvoicesExported",
);
export const undoPurchaseInvoicesPostedAtom = RlOneClient.mutation("undoPurchaseInvoicesPosted");
