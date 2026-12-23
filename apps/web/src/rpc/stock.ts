import type { StockPartKind } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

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

/** Today's valuation, for the value of each part and the total. */
export const stockValuationAtom = RlOneClient.query("stockValuation", {}, keys);

/** Parts whose free stock plus stock on order is below their minimum. */
export const minimumStockAtom = RlOneClient.query("minimumStockList", {}, keys);

/** Every open pallet, for the pallets-on-hand count. */
export const openPalletsAtom = RlOneClient.query("listPallets", { limit: 500 }, keys);

/** Open pallets of one part (built in render; identical payloads share one atom). */
export const partPalletsAtom = (partId: number) =>
  RlOneClient.query("listPallets", { partId, limit: 500 }, keys);

/** One part with its open pallets. */
export const partDetailAtom = (id: number) => RlOneClient.query("getPart", { id }, keys);

/** The latest movements of one part, newest first. */
export const partMovementsAtom = (partId: number, limit = 30) =>
  RlOneClient.query("listStockMovements", { partId, limit }, keys);

/** Customers, to show names next to account codes: the customer list's own atom, shared. */
export { customerListAtom as stockCustomersAtom } from "@/rpc/customers";

/** Reason codes and locations for the adjustment form. */
export const reasonCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "reason" });
export const locationCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "location" });
export const warehouseCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "warehouse" });

/** Units for the part form. */
export const unitCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "unit" });

/** Board grades, for a new board part. */
export const stockMaterialsAtom = RlOneClient.query("listMaterials", {});

/** Open and in-progress jobs a pallet can be allocated to. */
export const allocatableJobsAtom = RlOneClient.query(
  "listWorksOrders",
  { outstandingOnly: true, limit: 500 },
  keys,
);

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
