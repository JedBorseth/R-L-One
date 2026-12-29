import type { ListCollectionTripsPayload } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * Collection trips and the collection status of PO lines (docs/transport.md, "Collection
 * trips"). A change here also changes the collection schedule, which reads the purchasing key.
 */
export const collectionTripsKey = "collection-trips";
export const collectionKeys = [collectionTripsKey, purchasingKey];

export const collectionTripListAtom = (input: ListCollectionTripsPayload) =>
  wholeListAtom("pageCollectionTrips", input, {
    reactivityKeys: [collectionTripsKey],
    rowKey: (trip) => trip.tripNo,
  });

export const collectionTripAtom = (tripNo: number) =>
  RlOneClient.query("getCollectionTrip", { tripNo }, { reactivityKeys: [collectionTripsKey] });

export const createCollectionTripMutation = RlOneClient.mutation("createCollectionTrip");
export const updateCollectionTripMutation = RlOneClient.mutation("updateCollectionTrip");
export const setTripCollectionsMutation = RlOneClient.mutation("setTripCollections");
export const setCollectionTripStatusMutation = RlOneClient.mutation("setCollectionTripStatus");
export const deleteCollectionTripMutation = RlOneClient.mutation("deleteCollectionTrip");
export const planCollectionsMutation = RlOneClient.mutation("planCollections");
export const setCollectionStatusesMutation = RlOneClient.mutation("setCollectionStatuses");
