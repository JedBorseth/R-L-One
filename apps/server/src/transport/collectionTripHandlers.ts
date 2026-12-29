import {
  type CollectionTrip,
  CollectionTripRpcs,
  CurrentUser,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { nameOnly, seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";

/** Staff without `contacts.view` see where a collection is by the supplier's name only. */
export const collectionTripFor = (user: StaffUser, trip: CollectionTrip): CollectionTrip =>
  seesContacts(user)
    ? trip
    : {
        ...trip,
        notes: withoutContacts(trip.notes),
        collections: trip.collections.map((c) => ({ ...c, collectFrom: nameOnly(c.collectFrom) })),
      };

const visible = <E, R>(effect: Effect.Effect<CollectionTrip, E, R>) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    return collectionTripFor(user, yield* effect);
  });

export const CollectionTripHandlers = CollectionTripRpcs.toLayer(
  Effect.gen(function* () {
    const trips = yield* CollectionTripService;
    return {
      listCollectionTrips: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return (yield* trips.list(input)).map((t) => collectionTripFor(user, t));
        }),
      pageCollectionTrips: (input) =>
        onRows(offsetPage(trips.list, input), (rows) =>
          CurrentUser.use((user) =>
            Effect.map(rows, (found) => found.map((t) => collectionTripFor(user, t))),
          ),
        ),
      getCollectionTrip: ({ tripNo }) => visible(trips.get(tripNo)),
      createCollectionTrip: (input) => visible(trips.create(input)),
      updateCollectionTrip: (input) => visible(trips.update(input)),
      setTripCollections: (input) => visible(trips.setCollections(input)),
      setCollectionTripStatus: ({ tripNo, status }) => visible(trips.setStatus(tripNo, status)),
      deleteCollectionTrip: ({ tripNo }) => trips.remove(tripNo),
      planCollections: (input) => trips.plan(input),
      setCollectionStatuses: (input) => trips.setStatuses(input),
    };
  }),
).pipe(Layer.provide(CollectionTripService.layer.pipe(Layer.provide(TransportSetupRepo.layer))));
