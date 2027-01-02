import type { BoardOrderKind, IsoDate, PurchaseOrderSummary } from "@rl-one/domain";
import { pagedQuery, wholeListAtom } from "@/lib/paged-list";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";

/** Mutations that pass this key refetch every purchasing query. */
export const purchasingKey = "purchasing";

/** How the purchase order list pages (`useInfiniteList("pagePurchaseOrders", …)`). */
export const purchaseOrderListPaging = {
  reactivityKeys: [purchasingKey],
  rowKey: (po: PurchaseOrderSummary) => po.poNo,
};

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

const query = queriesOf(purchasingKey);

export const supplierPurchaseOrdersAtom = (supplierCode: string) =>
  query("listPurchaseOrders", { supplierCode, limit: 500 });

/**
 * Deliveries against their due dates this month and last: every supplier's, or one's. Other
 * people's changes refetch it at most every 30 seconds (docs/live-updates.md).
 */
export const supplierOnTimeQuery = (today: string, supplierCode?: string) =>
  query(
    "supplierOnTime",
    { asOf: today as IsoDate, ...(supplierCode === undefined ? {} : { supplierCode }) },
    { staleTime: "5 minutes" },
  );

export const purchaseOrderAtom = (poNo: number) => query("getPurchaseOrder", { poNo });

export const goodsReceiptsAtom = (poNo: number) => query("listGoodsReceipts", { poNo, limit: 500 });

export const goodsReceiptAtom = (grnNo: number) => query("getGoodsReceipt", { grnNo });

/** What the load tags of a receipt's pallets say. */
export const goodsReceiptTagsAtom = (grnNo: number) => query("goodsReceiptTags", { grnNo });

export const receiveGoodsAtom = RlOneClient.mutation("receiveGoods");

export const createPurchaseOrderAtom = RlOneClient.mutation("createPurchaseOrder");

/** The chipboard rolls a won partition quote, or the spec made from it, needs. */
export const rollNeedsAtom = (
  source: { readonly quoteNo: number } | { readonly specNo: string },
  breakSeq?: number,
) => query("rollNeeds", { ...source, ...(breakSeq === undefined ? {} : { breakSeq }) });

export const raiseRollPurchaseOrderAtom = RlOneClient.mutation("raiseRollPurchaseOrder");

/** Board Shortages' due range: proposals for jobs due between two dates (either may be open). */
export const jobBoardProposalsInRangeAtom = (range: {
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
}) => query("listJobBoardProposals", range);

/** Jobs whose item names no board, due in a range. */
export const jobsWithoutBoardInRangeAtom = (range: {
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
}) => query("listJobsWithoutBoard", range);

export const raiseJobBoardPurchaseOrdersAtom = RlOneClient.mutation("raiseJobBoardPurchaseOrders");
/** Holds free sheets of a job's own size for it, instead of buying them. */
export const holdFreeBoardForJobAtom = RlOneClient.mutation("holdFreeBoardForJob");

/** Bought-in components open kit jobs are short of, each with a proposed PO line. */
export const kitPartProposalsAtom = query("listKitPartProposals", {});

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
  query("listPurchasableParts", {
    supplierCode,
    ...(search.trim() ? { search: search.trim() } : {}),
    limit: 30,
  });

/** What a supplier charges for each bought-in product. */
export const supplierPartPricesAtom = (supplierCode: string) =>
  query("listSupplierPartPrices", { supplierCode, limit: 500 });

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
}) => query("listPurchaseOrdersToPrint", filter);
/** "Print board orders": one tab's board POs to print, or its recently printed ones. */
export const boardOrdersToPrintAtom = (filter: {
  readonly kind: BoardOrderKind;
  readonly printed: boolean;
}) => query("listBoardOrdersToPrint", filter);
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

/** The standard notes a buyer can put on a PO (Setup, Code tables, Standard PO notes). */
export const standardPoNotesAtom = codesQuery("standard_po_note");

/** Purchase order lines bought for a sales order: board and bought-in items for its lines. */
export const orderPurchaseLinesAtom = (salesOrderNo: number) =>
  query("listPurchaseOrderLines", { salesOrderNo, sortBy: "ordered", limit: 100 });

/** A supplier's PO lines with goods still to come. */
export const supplierLinesToComeAtom = (supplierCode: string) =>
  query("listPurchaseOrderLines", { supplierCode, outstandingOnly: true, limit: 500 });

/** The board on order for a sales order's jobs. */
export const boardLinesForOrderAtom = (salesOrderNo: number) =>
  query("listPurchaseOrderLines", { salesOrderNo, type: "board", limit: 500 });

/** One purchase order's lines with the sales order, customer and item each is bought for. */
export const purchaseOrderBookLinesAtom = (poNo: number) =>
  query("listPurchaseOrderLines", { poNo, limit: 500 });
