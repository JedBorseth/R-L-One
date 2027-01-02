import { type DriverDay, DriverRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProofEmails } from "../despatch/ProofEmails.ts";
import { withContacts } from "../shared/Contacts.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { hideCollectionTrip } from "./collectionTripHandlers.ts";
import { DeliveryFollowUps } from "./DeliveryFollowUps.ts";
import { DeliveryRecords } from "./DeliveryRecords.ts";
import { DriverService } from "./DriverService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";
import { hideTrip, visible } from "./tripHandlers.ts";

export const DriverHandlers = DriverRpcs.toLayer(
  Effect.gen(function* () {
    const drivers = yield* DriverService;
    return {
      getDriverDay: (input) =>
        drivers.day(input).pipe(
          withContacts(
            (day: DriverDay): DriverDay => ({
              ...day,
              trips: day.trips.map(hideTrip),
              collectionTrips: day.collectionTrips.map(hideCollectionTrip),
            }),
          ),
        ),
      confirmCollection: ({ tripNo, poLineId, collected, quantity }) =>
        drivers
          .confirmCollection(tripNo, poLineId, collected, quantity)
          .pipe(withContacts(hideCollectionTrip)),
      recordDelivery: (input) => visible(drivers.record(input)),
      recordNotDelivered: (input) => visible(drivers.recordNotDelivered(input)),
      moveRestOfTrip: (input) => visible(drivers.moveRest(input)),
      recordDeliveryWithoutTrip: (input) => drivers.recordWithoutTrip(input),
      changeDelivery: (input) => drivers.changeDelivery(input),
      markQuickStopDone: ({ tripNo, pickupId, done }) =>
        visible(drivers.markQuickStopDone(tripNo, pickupId, done)),
      markStopCalled: ({ tripNo, despatchNo, called }) =>
        visible(drivers.markCalled(tripNo, despatchNo, called)),
    };
  }),
).pipe(
  Layer.provide(
    DriverService.layer.pipe(
      Layer.provideMerge(TripService.layer),
      Layer.provideMerge(CollectionTripService.layer),
      Layer.provideMerge(TransportSetupRepo.layer),
      Layer.provideMerge(ProofEmails.layer),
      Layer.provideMerge(DeliveryRecords.layer.pipe(Layer.provide(DeliveryFollowUps.layer))),
    ),
  ),
);
