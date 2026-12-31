import type { IsoDate, PurchaseInvoiceStatus, PurchaseInvoiceType } from "@rl-one/domain";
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

/** One supplier's receipts a supplier invoice can be matched to. */
export const unallocatedReceiptsAtom = (filter: { readonly supplierCode: string }) =>
  RlOneClient.query(
    "listUnallocatedReceipts",
    { supplierCode: filter.supplierCode, limit: 5000 },
    { reactivityKeys: [purchasingKey] },
  );

/** Goods received and not invoiced as at a day, with totals that cover every line. */
export const receivedNotInvoicedAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) =>
  RlOneClient.query(
    "receivedNotInvoiced",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.asOf ? { asOf: filter.asOf } : {}),
    },
    { reactivityKeys: [purchasingKey] },
  );

/** Goods billed and not received as at a day: not come yet, or sent back and not credited. */
export const billedNotReceivedAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) =>
  RlOneClient.query(
    "billedNotReceived",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.asOf ? { asOf: filter.asOf } : {}),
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
export const purchaseInvoicesPayload = (filter: PurchaseInvoicesFilter) => ({
  ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
  ...(filter.type ? { type: filter.type } : {}),
  ...(filter.status ? { status: filter.status } : {}),
  ...(filter.search?.trim() ? { search: filter.search.trim() } : {}),
  ...(filter.invoicedFrom ? { invoicedFrom: filter.invoicedFrom } : {}),
  ...(filter.invoicedTo ? { invoicedTo: filter.invoicedTo } : {}),
  ...(filter.dueBy ? { dueBy: filter.dueBy } : {}),
  ...(filter.changedSinceExport ? { changedSinceExport: true } : {}),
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

/** What the invoices that match come to by day, account and tax code, and what to look at. */
export const supplierPostingTotalsAtom = (filter: PurchaseInvoicesFilter) =>
  RlOneClient.query("getSupplierPostingTotals", purchaseInvoicesPayload(filter), {
    reactivityKeys: [purchasingKey],
  });

/** Charges on purchase orders no supplier invoice bills yet. */
export const unbilledPurchaseChargesAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly asOf?: IsoDate | undefined;
}) =>
  RlOneClient.query(
    "listUnbilledPurchaseCharges",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.asOf ? { asOf: filter.asOf } : {}),
    },
    { reactivityKeys: [purchasingKey] },
  );

/** Purchase orders with charges on them, and what their goods cost to land. */
export const landedCostsAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly poNo?: number | undefined;
  readonly orderedFrom?: IsoDate | undefined;
  readonly orderedTo?: IsoDate | undefined;
}) =>
  RlOneClient.query(
    "listLandedCosts",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.poNo ? { poNo: filter.poNo } : {}),
      ...(filter.orderedFrom ? { orderedFrom: filter.orderedFrom } : {}),
      ...(filter.orderedTo ? { orderedTo: filter.orderedTo } : {}),
    },
    { reactivityKeys: [purchasingKey] },
  );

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
export const recordSupplierCreditAtom = RlOneClient.mutation("recordSupplierCredit");
export const updatePurchaseInvoiceAtom = RlOneClient.mutation("updatePurchaseInvoice");
export const removePurchaseInvoiceLineAtom = RlOneClient.mutation("removePurchaseInvoiceLine");
export const markPurchaseInvoicesPostedAtom = RlOneClient.mutation("markPurchaseInvoicesPosted");
export const markPurchaseInvoicesExportedAtom = RlOneClient.mutation(
  "markPurchaseInvoicesExported",
);
export const undoPurchaseInvoicesPostedAtom = RlOneClient.mutation("undoPurchaseInvoicesPosted");
