import type { IsoDate, PurchaseInvoiceStatus } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { keys, RlOneClient } from "@/rpc-client";
import { purchasingKey } from "./purchasing";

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
}) =>
  RlOneClient.query(
    "listSupplierReturns",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.grnNo ? { grnNo: filter.grnNo } : {}),
      ...(filter.returnedFrom ? { returnedFrom: filter.returnedFrom } : {}),
      ...(filter.returnedTo ? { returnedTo: filter.returnedTo } : {}),
      ...(filter.cancelled === undefined ? {} : { cancelled: filter.cancelled }),
      limit: 2000,
    },
    { reactivityKeys: [purchasingKey] },
  );

export const returnToSupplierAtom = RlOneClient.mutation("returnToSupplier");
export const cancelSupplierReturnAtom = RlOneClient.mutation("cancelSupplierReturn");

export const unallocatedReceiptsAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) =>
  RlOneClient.query(
    "listUnallocatedReceipts",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.asOf ? { asOf: filter.asOf } : {}),
      limit: 5000,
    },
    { reactivityKeys: [purchasingKey] },
  );

/** What suppliers billed off the PO price, and their extra charges. */
export const purchaseVariancesAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly invoicedFrom?: IsoDate | undefined;
  readonly invoicedTo?: IsoDate | undefined;
}) =>
  RlOneClient.query("listPurchaseVariances", purchaseInvoicesPayload(filter), {
    reactivityKeys: [purchasingKey],
  });

export interface PurchaseInvoicesFilter {
  readonly supplierCode?: string | undefined;
  readonly status?: PurchaseInvoiceStatus | undefined;
  readonly search?: string | undefined;
  readonly invoicedFrom?: IsoDate | undefined;
  readonly invoicedTo?: IsoDate | undefined;
  /** Due on or before this day. */
  readonly dueBy?: IsoDate | undefined;
}
export const purchaseInvoicesPayload = (filter: PurchaseInvoicesFilter) => ({
  ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
  ...(filter.status ? { status: filter.status } : {}),
  ...(filter.search?.trim() ? { search: filter.search.trim() } : {}),
  ...(filter.invoicedFrom ? { invoicedFrom: filter.invoicedFrom } : {}),
  ...(filter.invoicedTo ? { invoicedTo: filter.invoicedTo } : {}),
  ...(filter.dueBy ? { dueBy: filter.dueBy } : {}),
});

/** One supplier's invoices with a number like the one typed, to warn it is already in. */
export const purchaseInvoicesAtom = (filter: PurchaseInvoicesFilter) =>
  RlOneClient.query("listPurchaseInvoices", purchaseInvoicesPayload(filter), {
    reactivityKeys: [purchasingKey],
  });

/** Every invoice that matches, a page at a time. */
export const purchaseInvoicesList = (filter: PurchaseInvoicesFilter) =>
  pagedQuery("pagePurchaseInvoices", purchaseInvoicesPayload(filter), {
    reactivityKeys: [purchasingKey],
    rowKey: (invoice) => invoice.id,
  });

/** What every invoice that matches comes to, by currency. */
export const purchaseInvoiceTotalsAtom = (filter: PurchaseInvoicesFilter) =>
  RlOneClient.query("purchaseInvoiceTotals", purchaseInvoicesPayload(filter), {
    reactivityKeys: [purchasingKey],
  });

/** Read on demand (a download), so it leaves the cached screens fresh. */
export const exportPurchaseInvoiceLinesLookup = RlOneClient.lookup("exportPurchaseInvoiceLines");

export const purchaseInvoiceAtom = (id: number) =>
  RlOneClient.query("getPurchaseInvoice", { id }, { reactivityKeys: [purchasingKey] });

/** What suppliers bill besides goods, each with its expense account (Setup > Codes). */
export const supplierChargesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "supplier_charge" },
  { reactivityKeys: [keys.referenceCodes] },
);

export const allocatePurchaseInvoiceAtom = RlOneClient.mutation("allocatePurchaseInvoice");
export const updatePurchaseInvoiceAtom = RlOneClient.mutation("updatePurchaseInvoice");
export const removePurchaseInvoiceLineAtom = RlOneClient.mutation("removePurchaseInvoiceLine");
export const markPurchaseInvoicesPostedAtom = RlOneClient.mutation("markPurchaseInvoicesPosted");
