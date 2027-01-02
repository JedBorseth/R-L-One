import { estimatingKey } from "@/rpc/estimating";
import { specsKey } from "@/rpc/specs";
import { type Payload, queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Bulk price changes, recosts and spec deletions (docs/departures.md). Previews are lookups;
 * applying passes the keys of what it changes.
 */

export const specRecostsKey = "specRecosts";
export const supplierPriceChangesKey = "supplierPriceChanges";
export const specDeletionsKey = "specDeletions";

export const previewSpecRecostLookup = RlOneClient.lookup("previewSpecRecost");
export const applySpecRecostMutation = RlOneClient.mutation("applySpecRecost");
export const specRecostsAtom = queriesOf(specRecostsKey)("listSpecRecosts", {});
export const specRecostAtom = (id: number) => queriesOf(specRecostsKey)("getSpecRecost", { id });

export const previewSupplierPriceChangeLookup = RlOneClient.lookup("previewSupplierPriceChange");
export const applySupplierPriceChangeMutation = RlOneClient.mutation("applySupplierPriceChange");
/** Drops a change still waiting for its day. */
export const cancelSupplierPriceChangeMutation = RlOneClient.mutation("cancelSupplierPriceChange");
export const supplierPriceChangesAtom = queriesOf(supplierPriceChangesKey)(
  "listSupplierPriceChanges",
  {},
);
export const supplierPriceHistoryAtom = (query: Payload<"listSupplierPriceHistory">) =>
  queriesOf(supplierPriceChangesKey, estimatingKey)("listSupplierPriceHistory", query);

export const previewSpecDeletionLookup = RlOneClient.lookup("previewSpecDeletion");
export const deleteSpecsMutation = RlOneClient.mutation("deleteSpecs");
export const specDeletionsAtom = queriesOf(specDeletionsKey, specsKey)("listSpecDeletions", {});

export const recostKeys = [specRecostsKey, specsKey];
export const supplierPriceKeys = [supplierPriceChangesKey, estimatingKey];
export const specDeletionKeys = [specDeletionsKey, specsKey];
