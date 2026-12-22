import { type BoardStop, CurrentUser, DeliveryBoardRpcs, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { seesContacts } from "../shared/Contacts.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { DeliveryBoardService } from "./DeliveryBoardService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";

/** Staff without `contacts.view` see what a stop is and its town, not who to call there. */
const stopFor = (user: StaffUser, stop: BoardStop): BoardStop =>
  seesContacts(user) ? stop : { ...stop, contact: "", phone: "" };

export const DeliveryBoardHandlers = DeliveryBoardRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* DeliveryBoardService;
    return {
      deliveryBoard: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const board = yield* service.board({ ...input, viewerId: user.id });
          // Staff without `contacts.view` see who it goes to, not the town or post code.
          return seesContacts(user)
            ? board
            : {
                ...board,
                cards: board.cards.map((c) => ({ ...c, city: "", postcode: "" })),
                stops: board.stops.map((s) => stopFor(user, s)),
              };
        }),
      moveDeliveryCard: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.move(input, user.id);
        }),
      orderDeliveryLane: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.order(input, user.id);
        }),
      setDeliveryCardTags: (input) => service.setTags(input),
      setDeliveryCardAppointment: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.setAppointment(input, user.id);
        }),
      listDeliveryTags: () => service.tags(),
      saveDeliveryTag: (input) => service.saveTag(input),
      deleteDeliveryTag: ({ tagId }) => service.deleteTag(tagId),
      saveDeliveryNote: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.saveNote(input, user.id);
        }),
      moveDeliveryNote: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.moveNote(input, user.id);
        }),
      deleteDeliveryNote: ({ noteId }) => service.deleteNote(noteId),
      saveQuickStop: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return stopFor(user, yield* service.saveQuickStop(input, user.id));
        }),
      addPoPickup: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return (yield* service.addPoPickup(input, user.id)).map((s) => stopFor(user, s));
        }),
      moveBoardStop: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.moveStop(input, user.id);
        }),
      deleteBoardStop: ({ stopId }) => service.deleteStop(stopId),
      setBoardStopDone: ({ stopId, done }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.setStopDone(stopId, done, user.id);
        }),
      saveCourierTrip: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.saveCourierTrip(input, user.id);
        }),
      deleteCourierTrip: ({ courierTripId }) => service.deleteCourierTrip(courierTripId),
    };
  }),
).pipe(
  Layer.provide(
    DeliveryBoardService.layer.pipe(
      Layer.provide(
        TripService.layer.pipe(
          Layer.provideMerge(CollectionTripService.layer),
          Layer.provide(TransportSetupRepo.layer),
        ),
      ),
    ),
  ),
);
