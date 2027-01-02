import type { BoardOrderKind, IsoDate, PurchaseOrderSummary } from "@rl-one/domain";
import { firstPageAtom, pagedQuery, wholeListAtom } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";

/** Mutations that pass this key refetch every purchasing query. */
export const purchasingKey = "purchasing";

/** How the purchase order list pages (`useInfiniteList("pagePurchaseOrders", …)`). */
export const purchaseOrderListPaging = {
  reactivityKeys: [purchasingKey],
  rowKey: (po: PurchaseOrderSummary) => po.poNo,
};

/** The purchase order list as it first opens (open and part received), for a prefetch. */
export const purchaseOrderListFirstPage = firstPageAtom(
  "pagePurchaseOrders",
  { statuses: ["open", "part_received"] },
  purchaseOrderListPaging,
);

/** Every purchase order with an open or part-received line, page by page. */
export const outstandingPurchaseOrdersAtom = wholeListAtom(
  "pagePurchaseOrders",
  { outstandingOnly: true },
  purchaseOrderListPaging,
);

/** Every open and part-received line, page by page: due dates, chasing, overdue counts. */
export const outstandingLinesAtom = wholeListAtom(
  "pagePurchaseOrderLines",
  { outstandingOnly: true },
  { reactivityKeys: [purchasingKey], rowKey: (line) => line.id },
);

export const supplierPurchaseOrdersAtom = (supplierCode: string) =>
  RlOneClient.query(
    "listPurchaseOrders",
    { supplierCode, limit: 500 },
    { reactivityKeys: [purchasingKey] },
  );

/**
 * Deliveries against their due dates this month and last: every supplier's, or one's. Other
 * people's changes refetch it at most every 30 seconds (docs/live-updates.md).
 */
export const supplierOnTimeQuery = (today: string, supplierCode?: string) =>
  RlOneClient.query(
    "supplierOnTime",
    { asOf: today as IsoDate, ...(supplierCode === undefined ? {} : { supplierCode }) },
    { reactivityKeys: [purchasingKey], staleTime: "5 minutes" },
  );

export const purchaseOrderAtom = (poNo: number) =>
  RlOneClient.query("getPurchaseOrder", { poNo }, { reactivityKeys: [purchasingKey] });

/** The sent POs of a sales order whose supplier has an address the order has moved from. */
export const ordersSentToOldAddressAtom = (orderNo: number) =>
  RlOneClient.query(
    "listPurchaseOrdersSentToOldAddress",
    { orderNos: [orderNo] },
    { reactivityKeys: [purchasingKey] },
  );

/** The same, asked once an address has been saved. */
export const sentToOldAddressLookup = RlOneClient.lookup("listPurchaseOrdersSentToOldAddress");

export const goodsReceiptsAtom = (poNo: number) =>
  RlOneClient.query("listGoodsReceipts", { poNo, limit: 500 }, { reactivityKeys: [purchasingKey] });

export const goodsReceiptAtom = (grnNo: number) =>
  RlOneClient.query("getGoodsReceipt", { grnNo }, { reactivityKeys: [purchasingKey] });

/** What the load tags of a receipt's pallets say. */
export const goodsReceiptTagsAtom = (grnNo: number) =>
  RlOneClient.query("goodsReceiptTags", { grnNo }, { reactivityKeys: [purchasingKey] });

export const receiveGoodsAtom = RlOneClient.mutation("receiveGoods");

export const createPurchaseOrderAtom = RlOneClient.mutation("createPurchaseOrder");

/** The chipboard rolls a won partition quote, or the spec made from it, needs. */
export const rollNeedsAtom = (
  source: { readonly quoteNo: number } | { readonly specNo: string },
  breakSeq?: number,
) =>
  RlOneClient.query(
    "rollNeeds",
    { ...source, ...(breakSeq === undefined ? {} : { breakSeq }) },
    { reactivityKeys: [purchasingKey] },
  );

export const raiseRollPurchaseOrderAtom = RlOneClient.mutation("raiseRollPurchaseOrder");

/** Jobs that need board sheets, each with the board PO line RL One proposes. */
export const jobBoardProposalsAtom = RlOneClient.query(
  "listJobBoardProposals",
  {},
  { reactivityKeys: [purchasingKey] },
);

/** Board Shortages' due range: proposals for jobs due between two dates (either may be open). */
export const jobBoardProposalsInRangeAtom = (range: {
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
}) => RlOneClient.query("listJobBoardProposals", range, { reactivityKeys: [purchasingKey] });

/** Jobs whose item names no board, due in a range. */
export const jobsWithoutBoardInRangeAtom = (range: {
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
}) => RlOneClient.query("listJobsWithoutBoard", range, { reactivityKeys: [purchasingKey] });

export const raiseJobBoardPurchaseOrdersAtom = RlOneClient.mutation("raiseJobBoardPurchaseOrders");
/** Holds free sheets of a job's own size for it, instead of buying them. */
export const holdFreeBoardForJobAtom = RlOneClient.mutation("holdFreeBoardForJob");

/** Bought-in components open kit jobs are short of, each with a proposed PO line. */
export const kitPartProposalsAtom = RlOneClient.query(
  "listKitPartProposals",
  {},
  { reactivityKeys: [purchasingKey] },
);

export const raiseKitPartPurchaseOrdersAtom = RlOneClient.mutation("raiseKitPartPurchaseOrders");

/** Supplier follow-ups raised at goods in: on one PO, or every open one. */
export const purchaseFollowUpsAtom = (filter: {
  readonly poNo?: number;
  readonly openOnly?: boolean;
}) =>
  wholeListAtom(
    "pagePurchaseFollowUps",
    {
      ...(filter.poNo === undefined ? {} : { poNo: filter.poNo }),
      ...(filter.openOnly ? { openOnly: true } : {}),
    },
    { reactivityKeys: [purchasingKey], rowKey: (followUp) => followUp.id },
  );

export const clearPurchaseFollowUpAtom = RlOneClient.mutation("clearPurchaseFollowUp");
/** Takes board that came as another size or grade; the job, the stock and the follow-up change. */
export const acceptReceivedBoardAtom = RlOneClient.mutation("acceptReceivedBoard");

export const updatePurchaseOrderAtom = RlOneClient.mutation("updatePurchaseOrder");
export const setPurchaseOrderChargesAtom = RlOneClient.mutation("setPurchaseOrderCharges");
export const addPurchaseOrderLineAtom = RlOneClient.mutation("addPurchaseOrderLine");
export const updatePurchaseOrderLineAtom = RlOneClient.mutation("updatePurchaseOrderLine");
export const completePurchaseOrderLineAtom = RlOneClient.mutation("completePurchaseOrderLine");
export const cancelPurchaseOrderLineAtom = RlOneClient.mutation("cancelPurchaseOrderLine");

/** Bought-in products a stocked-product PO from this supplier can order, priced ones first. */
export const purchasablePartsAtom = (supplierCode: string, search: string) =>
  RlOneClient.query(
    "listPurchasableParts",
    { supplierCode, ...(search.trim() ? { search: search.trim() } : {}), limit: 30 },
    { reactivityKeys: [purchasingKey] },
  );

/** What a supplier charges for each bought-in product. */
export const supplierPartPricesAtom = (supplierCode: string) =>
  RlOneClient.query(
    "listSupplierPartPrices",
    { supplierCode, limit: 500 },
    { reactivityKeys: [purchasingKey] },
  );

export const upsertSupplierPartPriceAtom = RlOneClient.mutation("upsertSupplierPartPrice");
export const deleteSupplierPartPriceAtom = RlOneClient.mutation("deleteSupplierPartPrice");

/** Order book entries: the supplier's acknowledgement and the expected value of a line. */
export const setPurchaseOrderLineAcknowledgedAtom = RlOneClient.mutation(
  "setPurchaseOrderLineAcknowledged",
);
export const setPurchaseOrderLineExpectedValueAtom = RlOneClient.mutation(
  "setPurchaseOrderLineExpectedValue",
);

/** The buyer's part of a job: cancel a PO, record that it was sent, cancel a receipt. */
export const cancelPurchaseOrderAtom = RlOneClient.mutation("cancelPurchaseOrder");
/** The supplier's own order number, off their confirmation. */
export const setPurchaseOrderSupplierNoAtom = RlOneClient.mutation("setPurchaseOrderSupplierNo");
export const recordPurchaseOrderSentAtom = RlOneClient.mutation("recordPurchaseOrderSent");
export const cancelGoodsReceiptAtom = RlOneClient.mutation("cancelGoodsReceipt");

/** Printing board orders in a run (PCKp005, PCKp045) and the lock it puts on them (PCKs016). */
export const purchaseOrdersToPrintAtom = (filter: {
  readonly poNos?: ReadonlyArray<number>;
  readonly type?: "board" | "sundry" | "stocked_product" | "back_to_back" | "tooling";
  readonly supplierCode?: string;
  readonly orderedFrom?: IsoDate;
  readonly orderedTo?: IsoDate;
  readonly unprintedOnly?: boolean;
  readonly boardKind?: BoardOrderKind;
}) => RlOneClient.query("listPurchaseOrdersToPrint", filter, { reactivityKeys: [purchasingKey] });
/** "Print board orders": one tab's board POs to print, or its recently printed ones. */
export const boardOrdersToPrintAtom = (filter: {
  readonly kind: BoardOrderKind;
  readonly printed: boolean;
}) => RlOneClient.query("listBoardOrdersToPrint", filter, { reactivityKeys: [purchasingKey] });
export const markPurchaseOrdersPrintedAtom = RlOneClient.mutation("markPurchaseOrdersPrinted");
export const unlockPurchaseOrderAtom = RlOneClient.mutation("unlockPurchaseOrder");

/** Old board orders nothing needs (PCKs003), and cancelling several lines at once. */
export const staleBoardOrderLinesAtom = (filter: {
  readonly orderedBefore: IsoDate;
  readonly customerFrom?: string;
  readonly customerTo?: string;
}) =>
  wholeListAtom("pageStaleBoardOrderLines", filter, {
    reactivityKeys: [purchasingKey],
    rowKey: (line) => line.id,
  });
export const cancelPurchaseOrderLinesAtom = RlOneClient.mutation("cancelPurchaseOrderLines");

/** Supplier quote requests (PCKp023). */
export const supplierRequestsKey = "supplier-requests";
export const supplierRequestsList = (filter: {
  readonly supplierCode?: string;
  readonly specNo?: string;
  readonly quoteNo?: number;
  readonly includeClosed?: boolean;
}) =>
  pagedQuery("pageSupplierRequests", filter, {
    reactivityKeys: [supplierRequestsKey],
    rowKey: (request) => request.requestNo,
  });
export const supplierRequestAtom = (requestNo: number) =>
  RlOneClient.query("getSupplierRequest", { requestNo }, { reactivityKeys: [supplierRequestsKey] });
/** The requests that went to several suppliers together, cancelled ones included. */
export const requestGroupAtom = (groupNo: number) =>
  RlOneClient.query(
    "listSupplierRequests",
    { groupNo, includeClosed: true },
    { reactivityKeys: [supplierRequestsKey] },
  );
/** What each price on a reply would order, and the kept prices it would change. */
export const supplierRequestChoicesAtom = (requestNo: number) =>
  RlOneClient.query(
    "supplierRequestChoices",
    { requestNo },
    { reactivityKeys: [supplierRequestsKey, purchasingKey] },
  );
export const askOtherSuppliersAtom = RlOneClient.mutation("askOtherSuppliers");
export const keepSupplierRequestPricesAtom = RlOneClient.mutation("keepSupplierRequestPrices");
export const raiseSupplierRequestOrderAtom = RlOneClient.mutation("raiseSupplierRequestOrder");
export const createSupplierRequestAtom = RlOneClient.mutation("createSupplierRequest");
export const updateSupplierRequestAtom = RlOneClient.mutation("updateSupplierRequest");
export const recordSupplierRequestSentAtom = RlOneClient.mutation("recordSupplierRequestSent");
export const recordSupplierRequestReplyAtom = RlOneClient.mutation("recordSupplierRequestReply");
export const cancelSupplierRequestAtom = RlOneClient.mutation("cancelSupplierRequest");

/** Open jobs whose spec names no board, which Board to order cannot propose. */
export const jobsWithoutBoardAtom = RlOneClient.query(
  "listJobsWithoutBoard",
  {},
  { reactivityKeys: [purchasingKey] },
);

/** The standard notes a buyer can put on a PO (Setup, Code tables, Standard PO notes). */
export const standardPoNotesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "standard_po_note",
});

/** Purchase order lines bought for a sales order: board and bought-in items for its lines. */
export const orderPurchaseLinesAtom = (salesOrderNo: number) =>
  RlOneClient.query(
    "listPurchaseOrderLines",
    { salesOrderNo, sortBy: "ordered", limit: 100 },
    { reactivityKeys: [purchasingKey] },
  );

/** A supplier's PO lines with goods still to come. */
export const supplierLinesToComeAtom = (supplierCode: string) =>
  RlOneClient.query(
    "listPurchaseOrderLines",
    { supplierCode, outstandingOnly: true, limit: 500 },
    { reactivityKeys: [purchasingKey] },
  );

/** The board on order for a sales order's jobs. */
export const boardLinesForOrderAtom = (salesOrderNo: number) =>
  RlOneClient.query(
    "listPurchaseOrderLines",
    { salesOrderNo, type: "board", limit: 500 },
    { reactivityKeys: [purchasingKey] },
  );

/** One purchase order's lines with the sales order, customer and item each is bought for. */
export const purchaseOrderBookLinesAtom = (poNo: number) =>
  RlOneClient.query(
    "listPurchaseOrderLines",
    { poNo, limit: 500 },
    { reactivityKeys: [purchasingKey] },
  );
