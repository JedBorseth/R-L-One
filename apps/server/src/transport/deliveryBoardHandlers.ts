import {
  type BoardStop,
  CurrentUser,
  type DeliveryBoard,
  DeliveryBoardRpcs,
  type DeliveryNote,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { DeliveryBoardService } from "./DeliveryBoardService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";

/**
 * Staff without `contacts.view` see what a stop is and whose, not where it is or who to call
 * there, and no phone numbers or emails in its text.
 */
const stopFor = (user: StaffUser, stop: BoardStop): BoardStop =>
  seesContacts(user)
    ? stop
    : {
        ...stop,
        description: withoutContacts(stop.description),
        address: "",
        contact: "",
        phone: "",
        notes: withoutContacts(stop.notes),
        location: null,
      };

const noteFor = (user: StaffUser, note: DeliveryNote): DeliveryNote =>
  seesContacts(user) ? note : { ...note, body: withoutContacts(note.body) };

/**
 * Staff without `contacts.view` see who each delivery goes to, not its town, post code or
 * address: a trip's route, for Google Maps, is nothing but addresses, so it is empty.
 */
const boardFor = (user: StaffUser, board: DeliveryBoard): DeliveryBoard =>
  seesContacts(user)
    ? board
    : {
        ...board,
        trips: board.trips.map((t) => ({ ...t, route: [] })),
        cards: board.cards.map((c) => ({
          ...c,
          city: "",
          postcode: "",
          specialInstructions: withoutContacts(c.specialInstructions),
          appointment: c.appointment && {
            ...c.appointment,
            note: withoutContacts(c.appointment.note),
          },
        })),
        notes: board.notes.map((n) => noteFor(user, n)),
        stops: board.stops.map((s) => stopFor(user, s)),
        courierRoutes: board.courierRoutes.map((r) => ({ ...r, stops: [] })),
        cameBack: board.cameBack.map((b) => ({ ...b, reason: withoutContacts(b.reason) })),
      };

export const DeliveryBoardHandlers = DeliveryBoardRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* DeliveryBoardService;
    return {
      deliveryBoard: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return boardFor(user, yield* service.board({ ...input, viewerId: user.id }));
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
          return noteFor(user, yield* service.saveNote(input, user.id));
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
