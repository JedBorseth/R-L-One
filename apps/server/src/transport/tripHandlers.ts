import { type Trip, TripRpcs, type TripStop } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  appointmentWithoutContacts,
  deliveryWithoutContacts,
  instructionsWithoutContacts,
  nameOnly,
  withContacts,
  withoutContacts,
} from "../shared/Contacts.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf } from "../stock/redact.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";

/**
 * Staff without `contacts.view` see where a stop goes by name only: no street, phone or map
 * location (nor who signed for it, or where), and no phone numbers or emails in the notes. The
 * estimates stay.
 */
const hideStop = <S extends TripStop>(stop: S): S => ({
  ...stop,
  deliverTo: nameOnly(stop.deliverTo),
  location: null,
  callAheadNote: withoutContacts(stop.callAheadNote),
  deliveryInstructions: withoutContacts(stop.deliveryInstructions),
  orderInstructions: instructionsWithoutContacts(stop.orderInstructions),
  driverNote: withoutContacts(stop.driverNote ?? ""),
  appointment: appointmentWithoutContacts(stop.appointment ?? null),
  delivery: stop.delivery && deliveryWithoutContacts(stop.delivery),
  cameBack: stop.cameBack && deliveryWithoutContacts(stop.cameBack),
});

export const hideTrip = (trip: Trip): Trip => ({
  ...trip,
  notes: withoutContacts(trip.notes),
  stops: trip.stops.map(hideStop),
  lines: trip.lines.map((l) => ({
    ...l,
    deliverTo: nameOnly(l.deliverTo),
    location: null,
    specialInstructions: withoutContacts(l.specialInstructions),
    appointment: appointmentWithoutContacts(l.appointment),
  })),
  pickups: trip.pickups.map((p) => ({
    ...p,
    collectFrom: nameOnly(p.collectFrom),
    location: null,
    description: withoutContacts(p.description),
    notes: withoutContacts(p.notes),
    collections: p.collections.map((c) => ({ ...c, collectFrom: nameOnly(c.collectFrom) })),
  })),
});

export const visible = withContacts(hideTrip);

export const TripHandlers = TripRpcs.toLayer(
  Effect.gen(function* () {
    const trips = yield* TripService;
    const collections = yield* CollectionTripService;
    return {
      getTripBoard: ({ date }) =>
        trips.board(date).pipe(
          withContacts((board) => ({
            ...board,
            trips: board.trips.map(hideTrip),
            waiting: board.waiting.map(hideStop),
          })),
        ),
      getTrip: ({ tripNo }) => visible(trips.get(tripNo)),
      createTrip: (input) => visible(trips.create(input)),
      updateTrip: (input) => visible(trips.update(input)),
      setTripStops: (input) => visible(trips.setStops(input)),
      addTripStops: (input) => visible(trips.addStops(input)),
      moveTripStop: (input) => trips.moveStop(input),
      setTripStatus: ({ tripNo, status }) => visible(trips.setStatus(tripNo, status)),
      setStopCalled: ({ tripNo, despatchNo, called }) =>
        visible(trips.setCalled(tripNo, despatchNo, called)),
      deleteTrip: ({ tripNo }) => trips.remove(tripNo),
      planTrips: (input) =>
        trips.plan(input).pipe(
          withContacts((plan) => ({
            ...plan,
            trips: plan.trips.map((t) => ({
              ...t,
              stops: t.stops.map((s) => ({
                ...s,
                city: "",
                wanted: s.wanted === null ? null : withoutContacts(s.wanted),
              })),
            })),
            replaced: plan.replaced.map((t) => ({ ...t, notes: withoutContacts(t.notes) })),
          })),
        ),
      listUnmappedPlaces: () =>
        trips.unmappedPlaces.pipe(
          withContacts(eachOf((p) => ({ ...p, deliverTo: nameOnly(p.deliverTo) }))),
        ),
      listTrips: (input) => trips.list(input).pipe(withContacts(eachOf(hideTrip))),
      pageTrips: (input) => offsetPage(trips.list, input).pipe(withContacts(eachRowOf(hideTrip))),
      planOrderLines: (input) => trips.planLines(input),
      saveTripPickup: (input) =>
        visible(collections.savePickup(input).pipe(Effect.andThen(trips.get(input.tripNo)))),
      removeTripPickup: ({ tripNo, pickupId }) =>
        visible(collections.removePickup(tripNo, pickupId).pipe(Effect.andThen(trips.get(tripNo)))),
      getTripSheet: ({ tripNo }) =>
        trips
          .sheet(tripNo)
          .pipe(withContacts((sheet) => ({ ...sheet, trip: hideTrip(sheet.trip) }))),
    };
  }),
).pipe(
  Layer.provide(
    TripService.layer.pipe(
      Layer.provideMerge(CollectionTripService.layer),
      Layer.provide(TransportSetupRepo.layer),
    ),
  ),
);
