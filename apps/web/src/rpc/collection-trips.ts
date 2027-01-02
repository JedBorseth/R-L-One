import type { ListCollectionTripsPayload } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { purchasingKey } from "@/rpc/purchasing";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Collection trips (docs/transport.md). Their schedule also reads the purchasing key. */
export const collectionTripsKey = "collection-trips";
export const collectionKeys = [collectionTripsKey, purchasingKey];

export const collectionTripListAtom = (input: ListCollectionTripsPayload) =>
  wholeListAtom("pageCollectionTrips", input, {
    reactivityKeys: [collectionTripsKey],
    rowKey: (trip) => trip.tripNo,
  });

export const collectionTripAtom = (tripNo: number) =>
  queriesOf(collectionTripsKey)("getCollectionTrip", { tripNo });

export const createCollectionTripMutation = RlOneClient.mutation("createCollectionTrip");
export const updateCollectionTripMutation = RlOneClient.mutation("updateCollectionTrip");
export const setTripCollectionsMutation = RlOneClient.mutation("setTripCollections");
export const setCollectionTripStatusMutation = RlOneClient.mutation("setCollectionTripStatus");
export const deleteCollectionTripMutation = RlOneClient.mutation("deleteCollectionTrip");
export const planCollectionsMutation = RlOneClient.mutation("planCollections");
export const setCollectionStatusesMutation = RlOneClient.mutation("setCollectionStatuses");
