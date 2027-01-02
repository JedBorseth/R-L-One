import {
  type BoardStop,
  CurrentUser,
  type DeliveryBoard,
  DeliveryBoardRpcs,
  type DeliveryNote,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { appointmentWithoutContacts, withContacts, withoutContacts } from "../shared/Contacts.ts";
import { forViewer } from "../shared/followFilters.ts";
import { eachOf } from "../stock/redact.ts";
import { CollectionTripService } from "./CollectionTripService.ts";
import { DeliveryBoardService } from "./DeliveryBoardService.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { TripService } from "./TripService.ts";

/**
 * Staff without `contacts.view` see what a stop is and whose, not where it is or who to call
 * there, and no phone numbers or emails in its text.
 */
const hideStop = (stop: BoardStop): BoardStop => ({
  ...stop,
  description: withoutContacts(stop.description),
  address: "",
  contact: "",
  phone: "",
  notes: withoutContacts(stop.notes),
  location: null,
});

const hideNote = (note: DeliveryNote): DeliveryNote => ({
  ...note,
  body: withoutContacts(note.body),
});

/**
 * Staff without `contacts.view` see who each delivery goes to, not its town, post code or
 * address: a trip's route, for Google Maps, is nothing but addresses, so it is empty.
 */
const hideBoard = (board: DeliveryBoard): DeliveryBoard => ({
  ...board,
  trips: board.trips.map((t) => ({ ...t, route: [] })),
  cards: board.cards.map((c) => ({
    ...c,
    city: "",
    postcode: "",
    specialInstructions: withoutContacts(c.specialInstructions),
    appointment: appointmentWithoutContacts(c.appointment),
  })),
  notes: board.notes.map(hideNote),
  stops: board.stops.map(hideStop),
  courierRoutes: board.courierRoutes.map((r) => ({ ...r, stops: [] })),
  cameBack: board.cameBack.map((b) => ({ ...b, reason: withoutContacts(b.reason) })),
});

export const DeliveryBoardHandlers = DeliveryBoardRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* DeliveryBoardService;
    return {
      deliveryBoard: (input) => forViewer(input, service.board).pipe(withContacts(hideBoard)),
      moveDeliveryCard: (input) => CurrentUser.use((user) => service.move(input, user.id)),
      orderDeliveryLane: (input) => CurrentUser.use((user) => service.order(input, user.id)),
      setDeliveryCardTags: (input) => service.setTags(input),
      setDeliveryCardAppointment: (input) =>
        CurrentUser.use((user) => service.setAppointment(input, user.id)),
      listDeliveryTags: () => service.tags,
      saveDeliveryTag: (input) => service.saveTag(input),
      deleteDeliveryTag: ({ tagId }) => service.deleteTag(tagId),
      saveDeliveryNote: (input) =>
        CurrentUser.use((user) => service.saveNote(input, user.id)).pipe(withContacts(hideNote)),
      moveDeliveryNote: (input) => CurrentUser.use((user) => service.moveNote(input, user.id)),
      deleteDeliveryNote: ({ noteId }) => service.deleteNote(noteId),
      saveQuickStop: (input) =>
        CurrentUser.use((user) => service.saveQuickStop(input, user.id)).pipe(
          withContacts(hideStop),
        ),
      addPoPickup: (input) =>
        CurrentUser.use((user) => service.addPoPickup(input, user.id)).pipe(
          withContacts(eachOf(hideStop)),
        ),
      moveBoardStop: (input) => CurrentUser.use((user) => service.moveStop(input, user.id)),
      deleteBoardStop: ({ stopId }) => service.deleteStop(stopId),
      setBoardStopDone: ({ stopId, done }) =>
        CurrentUser.use((user) => service.setStopDone(stopId, done, user.id)),
      saveCourierTrip: (input) =>
        CurrentUser.use((user) => service.saveCourierTrip(input, user.id)),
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
