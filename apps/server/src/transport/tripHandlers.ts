import { CurrentUser, type StaffUser, type Trip, TripRpcs, type TripStop } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { nameOnly, seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";

/**
 * Staff without `contacts.view` see where a stop goes by name only: no street, phone or map
 * location (nor where the driver signed), and no phone numbers or emails in the notes. The
 * estimates stay.
 */
const stopFor = <S extends TripStop>(user: StaffUser, stop: S): S =>
  seesContacts(user)
    ? stop
    : {
        ...stop,
        deliverTo: nameOnly(stop.deliverTo),
        location: null,
        callAheadNote: withoutContacts(stop.callAheadNote),
        deliveryInstructions: withoutContacts(stop.deliveryInstructions),
        delivery: stop.delivery && {
          ...stop.delivery,
          location: null,
          note: withoutContacts(stop.delivery.note),
        },
      };

export const tripFor = (user: StaffUser, trip: Trip): Trip =>
  seesContacts(user)
    ? trip
    : {
        ...trip,
        stops: trip.stops.map((s) => stopFor(user, s)),
        lines: trip.lines.map((l) => ({ ...l, deliverTo: nameOnly(l.deliverTo) })),
      };

export const visible = <E, R>(effect: Effect.Effect<Trip, E, R>) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    return tripFor(user, yield* effect);
  });

export const TripHandlers = TripRpcs.toLayer(
  Effect.gen(function* () {
    const trips = yield* TripService;
    return {
      getTripBoard: ({ date }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const board = yield* trips.board(date);
          return {
            ...board,
            trips: board.trips.map((t) => tripFor(user, t)),
            waiting: board.waiting.map((s) => stopFor(user, s)),
          };
        }),
      getTrip: ({ tripNo }) => visible(trips.get(tripNo)),
      createTrip: (input) => visible(trips.create(input)),
      updateTrip: (input) => visible(trips.update(input)),
      setTripStops: (input) => visible(trips.setStops(input)),
      setTripStatus: ({ tripNo, status }) => visible(trips.setStatus(tripNo, status)),
      setStopCalled: ({ tripNo, despatchNo, called }) =>
        visible(trips.setCalled(tripNo, despatchNo, called)),
      deleteTrip: ({ tripNo }) => trips.remove(tripNo),
      planTrips: (input) => trips.plan(input),
      listTrips: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return (yield* trips.list(input)).map((t) => tripFor(user, t));
        }),
      planOrderLines: (input) => trips.planLines(input),
      getTripSheet: ({ tripNo }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const sheet = yield* trips.sheet(tripNo);
          return { ...sheet, trip: tripFor(user, sheet.trip) };
        }),
    };
  }),
).pipe(Layer.provide(TripService.layer.pipe(Layer.provide(TransportSetupRepo.layer))));
