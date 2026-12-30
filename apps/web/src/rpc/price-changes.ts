import { estimatingKey } from "@/rpc/estimating";
import { specsKey } from "@/rpc/specs";
import { RlOneClient } from "@/rpc-client";

/**
 * Bulk price changes, recosts and spec deletions (docs/departures.md, "Bulk price
 * changes and recosts"). Previews are lookups that run on demand; applying passes the keys of
 * what it changes, so the specs and supplier prices on screen refresh.
 */

export const specRecostsKey = "specRecosts";
export const supplierPriceChangesKey = "supplierPriceChanges";
export const specDeletionsKey = "specDeletions";

export const previewSpecRecostLookup = RlOneClient.lookup("previewSpecRecost");
export const applySpecRecostMutation = RlOneClient.mutation("applySpecRecost");
export const specRecostsAtom = RlOneClient.query(
  "listSpecRecosts",
  {},
  { reactivityKeys: [specRecostsKey] },
);
export const specRecostAtom = (id: number) =>
  RlOneClient.query("getSpecRecost", { id }, { reactivityKeys: [specRecostsKey] });

export const previewSupplierPriceChangeLookup = RlOneClient.lookup("previewSupplierPriceChange");
export const applySupplierPriceChangeMutation = RlOneClient.mutation("applySupplierPriceChange");
/** Drops a change still waiting for its day. */
export const cancelSupplierPriceChangeMutation = RlOneClient.mutation("cancelSupplierPriceChange");
export const supplierPriceChangesAtom = RlOneClient.query(
  "listSupplierPriceChanges",
  {},
  { reactivityKeys: [supplierPriceChangesKey] },
);
export const supplierPriceHistoryAtom = (query: {
  readonly supplierMaterialId?: number;
  readonly supplierCode?: string;
  readonly changeId?: number;
}) =>
  RlOneClient.query("listSupplierPriceHistory", query, {
    reactivityKeys: [supplierPriceChangesKey, estimatingKey],
  });

export const previewSpecDeletionLookup = RlOneClient.lookup("previewSpecDeletion");
export const deleteSpecsMutation = RlOneClient.mutation("deleteSpecs");
export const specDeletionsAtom = RlOneClient.query(
  "listSpecDeletions",
  {},
  { reactivityKeys: [specDeletionsKey, specsKey] },
);

/** What applying a recost changes. */
export const recostKeys = [specRecostsKey, specsKey];
/** What applying a supplier price change changes. */
export const supplierPriceKeys = [supplierPriceChangesKey, estimatingKey];
/** What deleting specs changes. */
export const specDeletionKeys = [specDeletionsKey, specsKey];
