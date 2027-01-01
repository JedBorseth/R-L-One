import { CurrentUser, DriverRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProofEmails } from "../despatch/ProofEmails.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { collectionTripFor } from "./collectionTripHandlers.ts";
import { DeliveryFollowUps } from "./DeliveryFollowUps.ts";
import { DeliveryRecords } from "./DeliveryRecords.ts";
import { DriverService } from "./DriverService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";
import { tripFor, visible } from "./tripHandlers.ts";

export const DriverHandlers = DriverRpcs.toLayer(
  Effect.gen(function* () {
    const drivers = yield* DriverService;
    return {
      getDriverDay: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const day = yield* drivers.day(input);
          return {
            ...day,
            trips: day.trips.map((t) => tripFor(user, t)),
            collectionTrips: day.collectionTrips.map((t) => collectionTripFor(user, t)),
          };
        }),
      confirmCollection: ({ tripNo, poLineId, collected, quantity }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return collectionTripFor(
            user,
            yield* drivers.confirmCollection(tripNo, poLineId, collected, quantity),
          );
        }),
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
