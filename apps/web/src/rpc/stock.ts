import { RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Stock screen. Every query passes `stockKey`, so a stock
 * adjustment (or a despatch, which takes stock off pallets) refetches them all.
 */
export const stockKey = "stock";

const keys = { reactivityKeys: [stockKey] };

/** Every active part with its stock figures (one 500-row page covers RL's parts list). */
export const stockPartsAtom = RlOneClient.query("listParts", { limit: 500 }, keys);

/** Today's valuation, for the value of each part and the total. */
export const stockValuationAtom = RlOneClient.query("stockValuation", {}, keys);

/** Parts whose free stock plus stock on order is below their minimum. */
export const minimumStockAtom = RlOneClient.query("minimumStockList", {}, keys);

/** Every open pallet, for the pallets-on-hand count. */
export const openPalletsAtom = RlOneClient.query("listPallets", { limit: 500 }, keys);

/** Open pallets of one part (built in render; identical payloads share one atom). */
export const partPalletsAtom = (partId: number) =>
  RlOneClient.query("listPallets", { partId, limit: 500 }, keys);

/** The latest movements of one part, newest first. */
export const partMovementsAtom = (partId: number) =>
  RlOneClient.query("listStockMovements", { partId, limit: 30 }, keys);

/** Customers, to show names next to account codes. */
export const stockCustomersAtom = RlOneClient.query("listCustomers", { limit: 500 });

/** Reason codes and locations for the adjustment form. */
export const reasonCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "reason" });
export const locationCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "location" });

export const adjustStockAtom = RlOneClient.mutation("adjustStock");
