import type {
  DeliveryBoardPayload,
  DeliverySchedulePayload,
  IsoDate,
  ListTripsPayload,
} from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";
import { customersListKey } from "./customers";
import { despatchKey } from "./despatch";

/** Trips and the day's board (docs/transport.md, "Trips"). */
export const tripsKey = "trips";
/** The driver's day (docs/transport.md, "Driver mode"). */
export const driverKey = "driver";

/** What became of a BOL shows on its trip, its page and the driver's phone. */
export const deliveryRecordKeys = [driverKey, tripsKey, despatchKey];
export const recordNotDeliveredMutation = RlOneClient.mutation("recordNotDelivered");
/** What a truck that is out has left goes on another trip. */
export const moveRestOfTripMutation = RlOneClient.mutation("moveRestOfTrip");
export const recordDeliveryWithoutTripMutation = RlOneClient.mutation("recordDeliveryWithoutTrip");
export const changeDeliveryMutation = RlOneClient.mutation("changeDelivery");

export const tripBoardAtom = (date: string) =>
  RlOneClient.query("getTripBoard", { date: date as IsoDate }, { reactivityKeys: [tripsKey] });

export const tripAtom = (tripNo: number) =>
  RlOneClient.query("getTrip", { tripNo }, { reactivityKeys: [tripsKey] });

/** Addresses with deliveries of ours to come that are not on the map. */
export const unmappedPlacesAtom = RlOneClient.query("listUnmappedPlaces", undefined, {
  reactivityKeys: [tripsKey, customersListKey],
});

export const createTripMutation = RlOneClient.mutation("createTrip");
export const updateTripMutation = RlOneClient.mutation("updateTrip");
export const setTripStopsMutation = RlOneClient.mutation("setTripStops");
export const addTripStopsMutation = RlOneClient.mutation("addTripStops");
/** A shipped BOL onto another planned trip, or off its trip; its invoice stays as it is. */
export const moveTripStopMutation = RlOneClient.mutation("moveTripStop");
export const setTripStatusMutation = RlOneClient.mutation("setTripStatus");
export const setStopCalledMutation = RlOneClient.mutation("setStopCalled");
export const deleteTripMutation = RlOneClient.mutation("deleteTrip");
export const planTripsMutation = RlOneClient.mutation("planTrips");
export const planOrderLinesMutation = RlOneClient.mutation("planOrderLines");
export const saveTripPickupMutation = RlOneClient.mutation("saveTripPickup");
export const removeTripPickupMutation = RlOneClient.mutation("removeTripPickup");

export const tripListAtom = (input: ListTripsPayload) =>
  wholeListAtom("pageTrips", input, { reactivityKeys: [tripsKey], rowKey: (trip) => trip.tripNo });

export const tripSheetAtom = (tripNo: number) =>
  RlOneClient.query("getTripSheet", { tripNo }, { reactivityKeys: [tripsKey] });

export const deliveryScheduleAtom = (input: DeliverySchedulePayload) =>
  wholeListAtom("pageDeliverySchedule", input, {
    reactivityKeys: [tripsKey],
    rowKey: (row) => `${row.salesOrderLineId}-${row.callOffSeq ?? 0}`,
  });

export const deliveryScheduleByDayAtom = (
  input: Parameters<typeof RlOneClient.query<"deliveryScheduleByDay">>[1],
) =>
  RlOneClient.query("deliveryScheduleByDay", input, {
    reactivityKeys: [tripsKey],
  });

/** The delivery board: the schedule as lanes (docs/transport.md, "Delivery board"). */
export const deliveryBoardAtom = (input: DeliveryBoardPayload) =>
  RlOneClient.query("deliveryBoard", input, { reactivityKeys: [tripsKey] });

export const moveDeliveryCardMutation = RlOneClient.mutation("moveDeliveryCard");
export const orderDeliveryLaneMutation = RlOneClient.mutation("orderDeliveryLane");
export const setDeliveryCardTagsMutation = RlOneClient.mutation("setDeliveryCardTags");
export const setDeliveryCardAppointmentMutation = RlOneClient.mutation(
  "setDeliveryCardAppointment",
);

/** The delivery board's tags (Trello card 78): staff keep the list themselves. */
export const deliveryTagsAtom = RlOneClient.query("listDeliveryTags", undefined, {
  reactivityKeys: [tripsKey],
});
export const saveDeliveryTagMutation = RlOneClient.mutation("saveDeliveryTag");
export const deleteDeliveryTagMutation = RlOneClient.mutation("deleteDeliveryTag");
export const saveDeliveryNoteMutation = RlOneClient.mutation("saveDeliveryNote");
export const moveDeliveryNoteMutation = RlOneClient.mutation("moveDeliveryNote");
export const deleteDeliveryNoteMutation = RlOneClient.mutation("deleteDeliveryNote");

/** Stops on the board that are not deliveries (docs/transport.md, "Board stops"). */
export const saveQuickStopMutation = RlOneClient.mutation("saveQuickStop");
export const addPoPickupMutation = RlOneClient.mutation("addPoPickup");
export const moveBoardStopMutation = RlOneClient.mutation("moveBoardStop");
export const deleteBoardStopMutation = RlOneClient.mutation("deleteBoardStop");
export const setBoardStopDoneMutation = RlOneClient.mutation("setBoardStopDone");
export const saveCourierTripMutation = RlOneClient.mutation("saveCourierTrip");
export const deleteCourierTripMutation = RlOneClient.mutation("deleteCourierTrip");
