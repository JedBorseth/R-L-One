import type { StockPartKind } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { purchasingKey } from "@/rpc/purchasing";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Stock screen. Every query passes `stockKey`, so a stock
 * adjustment (or a despatch, which takes stock off pallets) refetches them all.
 */
export const stockKey = "stock";

const keys = { reactivityKeys: [stockKey] };

/** Every active part by part number, with its stock figures, page by page. */
export const stockPartsAtom = wholeListAtom("pageParts", {}, { ...keys, rowKey: (p) => p.id });

/** Every active part of one kind, for choosing where to transfer stock. */
export const partsOfKindAtom = (kind: StockPartKind) =>
  wholeListAtom("pageParts", { kind }, { ...keys, rowKey: (p) => p.id });

const query = queriesOf(stockKey);

/** Today's valuation, for the value of each part and the total. */
export const stockValuationAtom = query("stockValuation", {});

/** Parts whose free stock plus stock on order is below their minimum. */
export const minimumStockAtom = query("minimumStockList", {});

/** How many pallets are on hand, and how many of them are allocated to jobs. */
export const openPalletCountsAtom = query("openPalletCounts", undefined);

/** Open pallets of one part (built in render; identical payloads share one atom). */
export const partPalletsAtom = (partId: number) => query("listPallets", { partId, limit: 500 });

/** One part with its open pallets. */
export const partDetailAtom = (id: number) => query("getPart", { id });

/** The latest movements of one part, newest first. */
export const partMovementsAtom = (partId: number, limit = 30) =>
  query("listStockMovements", { partId, limit });

/** Customers, to show names next to account codes: the customer list's own atom, shared. */
export { customerListAtom as stockCustomersAtom } from "@/rpc/customers";

/** What the load tags of these pallets say. */
export const loadTagsAtom = (palletIds: ReadonlyArray<number>) =>
  query("listLoadTags", { palletIds: [...palletIds] });

/** Reason codes and locations for the adjustment form. */
export const reasonCodesAtom = codesQuery("reason");
export const locationCodesAtom = codesQuery("location");
export const warehouseCodesAtom = codesQuery("warehouse");

/** Units for the part form. */
export const unitCodesAtom = codesQuery("unit");

/** Board grades, for a new board part. */
export const stockMaterialsAtom = RlOneClient.query("listMaterials", {});

/** Open and in-progress jobs a pallet can be allocated to. */
export const allocatableJobsAtom = query("listWorksOrders", { outstandingOnly: true, limit: 500 });

export const adjustStockAtom = RlOneClient.mutation("adjustStock");
export const adjustPalletStockAtom = RlOneClient.mutation("adjustPalletStock");
export const recordWarehouseUseAtom = RlOneClient.mutation("recordWarehouseUse");
export const transferStockAtom = RlOneClient.mutation("transferStock");
export const allocatePalletAtom = RlOneClient.mutation("allocatePallet");
export const createPartAtom = RlOneClient.mutation("createPart");
export const updatePartAtom = RlOneClient.mutation("updatePart");

/** Board stock: stock sheet sizes against their minimums (built in render; payloads share atoms). */
export const stockBoardAtom = (query: {
  readonly includeJobBoard?: boolean;
  readonly includeInactive?: boolean;
}) => RlOneClient.query("listStockBoard", query, { reactivityKeys: [stockKey, purchasingKey] });

export const raiseStockBoardPurchaseOrdersAtom = RlOneClient.mutation(
  "raiseStockBoardPurchaseOrders",
);

/**
 * A review of stock sheets being ordered (MSF, price breaks, weeks of cover, the suggestion
 * from usage); orders nothing. Built in render from a settled payload.
 */
export const stockBoardReviewAtom = (payload: {
  readonly lines: ReadonlyArray<{
    readonly partId: number;
    readonly supplierCode: string;
    readonly quantity: number;
    readonly pricePerMsf?: number;
  }>;
  readonly poNo?: number;
}) =>
  RlOneClient.query("reviewStockBoardOrder", payload, {
    reactivityKeys: [stockKey, purchasingKey],
    timeToLive: "1 minute",
  });

export const setStockBoardSettingsAtom = RlOneClient.mutation("setStockBoardSettings");

/** Split a finished pallet in two (both need a new load tag). */
export const splitPalletAtom = RlOneClient.mutation("splitPallet");

/** Put whole pallets at another location, all of them or none. */
export const movePalletsAtom = RlOneClient.mutation("movePallets");

/** One pallet in stock by the number on its load tag, and where it is; empty when there is none. */
export const palletAtom = (palletId: number) => query("listPallets", { palletId, limit: 1 });
/** The same, looked up once as a move is about to be made. */
export const fetchPalletAtom = RlOneClient.lookup("listPallets");

/**
 * Board sheets per PO lot: one part's, the lots a job can be issued (free and held for it), or
 * trim only. Built in render; identical payloads share one atom.
 */
export const boardLotsAtom = (payload: {
  readonly partId?: number;
  readonly woNo?: number;
  readonly trimOnly?: boolean;
}) => query("listBoardLots", payload);

/** Recall tracing from a board PO number. */
export const traceBoardPoAtom = (poRef: string) => query("traceBoardPo", { poRef });

/** The trim cut-off: sheets, and the smallest sheet worth tracking. */
export const trimSettingsAtom = query("getTrimSettings", {});
export const setTrimSettingsAtom = RlOneClient.mutation("setTrimSettings");

/** Moves to trim and lots added by hand, newest first (all, or one job's moves). */
export const trimMovesAtom = (woNo?: number) =>
  query("listTrimMoves", woNo === undefined ? {} : { woNo });

export const moveToTrimAtom = RlOneClient.mutation("moveToTrim");
export const addTrimLotAtom = RlOneClient.mutation("addTrimLot");
export const moveTrimToRackAtom = RlOneClient.mutation("moveTrimToRack");

/** A job's rack trim and leftovers moved to trim. */
export const jobTrimAtom = (woNo: number) => query("getJobTrim", { woNo });
export const markRackTrimAtom = RlOneClient.mutation("markRackTrim");
export const unmarkRackTrimAtom = RlOneClient.mutation("unmarkRackTrim");
