import { type CollectionTrip, CollectionTripRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { nameOnly, withContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf } from "../stock/redact.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";

/** Staff without `contacts.view` see where a collection is by the supplier's name only. */
export const hideCollectionTrip = (trip: CollectionTrip): CollectionTrip => ({
  ...trip,
  notes: withoutContacts(trip.notes),
  collections: trip.collections.map((c) => ({ ...c, collectFrom: nameOnly(c.collectFrom) })),
});

const visible = withContacts(hideCollectionTrip);

export const CollectionTripHandlers = CollectionTripRpcs.toLayer(
  Effect.gen(function* () {
    const trips = yield* CollectionTripService;
    return {
      listCollectionTrips: (input) =>
        trips.list(input).pipe(withContacts(eachOf(hideCollectionTrip))),
      pageCollectionTrips: (input) =>
        offsetPage(trips.list, input).pipe(withContacts(eachRowOf(hideCollectionTrip))),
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
