import type { DeliverySchedulePayload, IsoDate, ListTripsPayload } from "@rl-one/domain";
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
export const planOrderLinesMutation = RlOneClient.mutation("planOrderLines");
export const saveTripPickupMutation = RlOneClient.mutation("saveTripPickup");
export const removeTripPickupMutation = RlOneClient.mutation("removeTripPickup");

export const tripListAtom = (input: ListTripsPayload) =>
  RlOneClient.query("listTrips", input, { reactivityKeys: [tripsKey] });

export const tripSheetAtom = (tripNo: number) =>
  RlOneClient.query("getTripSheet", { tripNo }, { reactivityKeys: [tripsKey] });

export const deliveryScheduleAtom = (input: DeliverySchedulePayload) =>
  RlOneClient.query("deliverySchedule", input, { reactivityKeys: [tripsKey] });

export const deliveryScheduleByDayAtom = (
  input: Parameters<typeof RlOneClient.query<"deliveryScheduleByDay">>[1],
) =>
  RlOneClient.query("deliveryScheduleByDay", input, {
    reactivityKeys: [tripsKey],
  });
