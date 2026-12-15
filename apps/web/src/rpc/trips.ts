import type { IsoDate } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Trips and the day's board (docs/transport.md, "Trips"). */
export const tripsKey = "trips";

export const tripBoardAtom = (date: string) =>
  RlOneClient.query("getTripBoard", { date: date as IsoDate }, { reactivityKeys: [tripsKey] });

export const createTripMutation = RlOneClient.mutation("createTrip");
export const updateTripMutation = RlOneClient.mutation("updateTrip");
export const setTripStopsMutation = RlOneClient.mutation("setTripStops");
export const setTripStatusMutation = RlOneClient.mutation("setTripStatus");
export const setStopCalledMutation = RlOneClient.mutation("setStopCalled");
export const deleteTripMutation = RlOneClient.mutation("deleteTrip");
export const planTripsMutation = RlOneClient.mutation("planTrips");
