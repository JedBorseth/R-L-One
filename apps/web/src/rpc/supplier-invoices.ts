import type { IsoDate, PurchaseInvoiceStatus } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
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
}) =>
  RlOneClient.query(
    "listSupplierReturns",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.grnNo ? { grnNo: filter.grnNo } : {}),
      ...(filter.returnedFrom ? { returnedFrom: filter.returnedFrom } : {}),
      ...(filter.returnedTo ? { returnedTo: filter.returnedTo } : {}),
      limit: 2000,
    },
    { reactivityKeys: [purchasingKey] },
  );

export const returnToSupplierAtom = RlOneClient.mutation("returnToSupplier");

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

export const purchaseInvoicesAtom = (filter: {
  readonly supplierCode?: string | undefined;
  readonly status?: PurchaseInvoiceStatus | undefined;
  readonly search?: string | undefined;
  readonly invoicedFrom?: IsoDate | undefined;
  readonly invoicedTo?: IsoDate | undefined;
}) =>
  RlOneClient.query(
    "listPurchaseInvoices",
    {
      ...(filter.supplierCode ? { supplierCode: filter.supplierCode } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.search?.trim() ? { search: filter.search.trim() } : {}),
      ...(filter.invoicedFrom ? { invoicedFrom: filter.invoicedFrom } : {}),
      ...(filter.invoicedTo ? { invoicedTo: filter.invoicedTo } : {}),
      limit: 500,
    },
    { reactivityKeys: [purchasingKey] },
  );

export const purchaseInvoiceAtom = (id: number) =>
  RlOneClient.query("getPurchaseInvoice", { id }, { reactivityKeys: [purchasingKey] });

export const allocatePurchaseInvoiceAtom = RlOneClient.mutation("allocatePurchaseInvoice");
export const removePurchaseInvoiceLineAtom = RlOneClient.mutation("removePurchaseInvoiceLine");
export const markPurchaseInvoicesPostedAtom = RlOneClient.mutation("markPurchaseInvoicesPosted");
