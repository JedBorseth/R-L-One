import { RlOneClient } from "@/rpc-client";

/** Mutations that pass this key refetch every purchasing query. */
export const purchasingKey = "purchasing";

/** The most recent purchase orders (the server caps a page at 500). */
export const purchaseOrdersAtom = RlOneClient.query(
  "listPurchaseOrders",
  { limit: 500 },
  { reactivityKeys: [purchasingKey] },
);

/** Open and part-received lines: due dates, chasing, overdue counts. */
export const outstandingLinesAtom = RlOneClient.query(
  "listPurchaseOrderLines",
  { outstandingOnly: true, limit: 500 },
  { reactivityKeys: [purchasingKey] },
);

export const supplierPurchaseOrdersAtom = (supplierCode: string) =>
  RlOneClient.query(
    "listPurchaseOrders",
    { supplierCode, limit: 500 },
    { reactivityKeys: [purchasingKey] },
  );

export const purchaseOrderAtom = (poNo: number) =>
  RlOneClient.query("getPurchaseOrder", { poNo }, { reactivityKeys: [purchasingKey] });

export const goodsReceiptsAtom = (poNo: number) =>
  RlOneClient.query("listGoodsReceipts", { poNo, limit: 500 }, { reactivityKeys: [purchasingKey] });

export const goodsReceiptAtom = (grnNo: number) =>
  RlOneClient.query("getGoodsReceipt", { grnNo }, { reactivityKeys: [purchasingKey] });

export const receiveGoodsAtom = RlOneClient.mutation("receiveGoods");
