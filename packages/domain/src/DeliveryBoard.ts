import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  FollowFilters,
  InvalidState,
  IsoDate,
  NotFound,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import { ScheduleRow } from "./DeliverySchedule.ts";
import { TimeOfDay } from "./Transport.ts";
import { TripNo, TripStatus } from "./Trip.ts";

/**
 * The delivery board (Trello card 62; docs/transport.md, "Delivery board"): the delivery
 * schedule as lanes, the way the shop planned deliveries on its Trello board. Deliveries still
 * owed wait in Unscheduled, Hold or Customer pick-up / courier, or sit on a weekday of this
 * week or next, on one of that day's trips or on the day alone. Staff drag them between lanes
 * and keep short notes on a day ("pickup 10am ish").
 */

/**
 * Where a delivery sits on the board. `day`: planned for a day (its trip's, or one it was put
 * on with no trip yet).
 */
export const DeliveryLane = Schema.Literals(["unscheduled", "hold", "pickup", "day"]);
export type DeliveryLane = typeof DeliveryLane.Type;

export const DELIVERY_LANE_LABELS: Record<DeliveryLane, string> = {
  unscheduled: "Unscheduled",
  hold: "Hold",
  pickup: "Customer pick-up / courier",
  day: "Day",
};

/** The lanes a note can go in: any but Unscheduled, which lists what nobody has planned. */
export const DeliveryNoteLane = Schema.Literals(["hold", "pickup", "day"]);
export type DeliveryNoteLane = typeof DeliveryNoteLane.Type;

/** The colours a tag can take. */
export const DeliveryTagColour = Schema.Literals([
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "grey",
]);
export type DeliveryTagColour = typeof DeliveryTagColour.Type;

export const DELIVERY_TAG_COLOURS: Record<DeliveryTagColour, string> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  grey: "Grey",
};

export const DELIVERY_TAG_NAME_MAX = 30;

/**
 * A tag staff put on delivery cards (Trello card 78), as labels were on the Trello board. Staff
 * keep the list themselves; Rush, Morning and Blind ship to start.
 */
export const DeliveryTag = Schema.Struct({
  tagId: RowId,
  name: Schema.String,
  colour: DeliveryTagColour,
  /** The delivery ships blind: a BOL made from the board starts blind (no RL Packaging). */
  blind: Schema.Boolean,
});
export type DeliveryTag = typeof DeliveryTag.Type;

/** Add a tag (no `tagId`) or change one. */
export const SaveDeliveryTagPayload = Schema.Struct({
  tagId: Schema.optionalKey(RowId),
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(DELIVERY_TAG_NAME_MAX)),
  colour: DeliveryTagColour,
  blind: Schema.optionalKey(Schema.Boolean),
});
export type SaveDeliveryTagPayload = typeof SaveDeliveryTagPayload.Type;

export const DELIVERY_APPOINTMENT_NOTE_MAX = 100;

/**
 * A delivery's appointment: at a time (`from` alone), in a window (`from` to `to`), or wanted
 * with the time not set yet (neither); with a short note ("dock 4").
 */
export const DeliveryAppointment = Schema.Struct({
  from: Schema.NullOr(TimeOfDay),
  to: Schema.NullOr(TimeOfDay),
  note: Schema.String,
});
export type DeliveryAppointment = typeof DeliveryAppointment.Type;

/** A delivery still owed, as a card on the board: a delivery schedule row and where it sits. */
export const DeliveryCard = Schema.Struct({
  ...ScheduleRow.fields,
  /** On a trip it is always `day`, on the trip's date. */
  lane: DeliveryLane,
  /** The day it goes: its trip's date, else the day it was put on; null off the days. */
  plannedOn: Schema.NullOr(IsoDate),
  /** The courier trip it goes on, on its day; null on our own trip or none. */
  courierTripId: Schema.NullOr(RowId),
  /** Its tags, in the tag list's order. */
  tagIds: Schema.Array(RowId),
  appointment: Schema.NullOr(DeliveryAppointment),
  /** The window the customer takes deliveries in (`DeliveryWindow`), as a hint. */
  deliveryWindow: Schema.String,
  /** The order's delivery address; null for the account's own. */
  deliveryAddressId: Schema.NullOr(RowId),
  /** The call-off instalment's id; null without one. */
  callOffId: Schema.NullOr(RowId),
  /** The quantity no instalment of a call-off line calls off. */
  unscheduled: Schema.Boolean,
  /** The open draft note (the BOL printed before it ships) it is on; null when on none. */
  bolDraftNo: Schema.NullOr(RowId),
  /** When that draft note was last printed, and by whom; null if never. */
  bolPrintedAt: Schema.NullOr(Schema.Date),
  bolPrintedBy: Schema.NullOr(Schema.String),
  /** The draft note prints blind. */
  bolBlind: Schema.Boolean,
  /**
   * Its place in its lane, low first (Trello card 75): on a trip, the trip's order (its line's
   * `seq`); elsewhere, where staff dragged it. Null when nobody has put it in order: after the
   * rest, by due date.
   */
  position: Schema.NullOr(Schema.Int),
});
export type DeliveryCard = typeof DeliveryCard.Type;

/** A delivery trip on one of the board's days, in short. */
export const DeliveryBoardTrip = Schema.Struct({
  tripNo: TripNo,
  tripDate: IsoDate,
  /** Its place among the day's trips, by departure: "Trip 1", "Trip 2". */
  dayNo: Schema.Int,
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  departAt: Schema.NullOr(TimeOfDay),
  /** Despatches on it (stops). */
  stops: Schema.Int,
  /** Pallet spaces taken where it is fullest, and what the truck holds. */
  spotsUsed: Schema.Int,
  spots: Schema.Int,
});
export type DeliveryBoardTrip = typeof DeliveryBoardTrip.Type;

/**
 * A courier trip (Trello card 76): deliveries a courier takes on a day, as staff group them
 * ("Courier 1"). The board's alone: no truck or driver of ours, so it is on no trips board,
 * load, route or driver's day.
 */
export const CourierTrip = Schema.Struct({
  courierTripId: RowId,
  tripDate: IsoDate,
  /** Its place among the day's courier trips: "Courier 1", "Courier 2". */
  dayNo: Schema.Int,
  /** Who carries it; empty until staff say. */
  carrier: Schema.String,
});
export type CourierTrip = typeof CourierTrip.Type;

/** How staff name a trip on its day: "Trip 1", or "Courier 2". */
export const dayTripName = (trip: { readonly dayNo: number; readonly courierTripId?: number }) =>
  `${trip.courierTripId === undefined ? "Trip" : "Courier"} ${trip.dayNo}`;

/** A free-text card staff keep in a lane, such as "pickup 10am ish" on a day. */
export const DeliveryNote = Schema.Struct({
  noteId: RowId,
  lane: DeliveryNoteLane,
  /** Its day; null in Hold or Customer pick-up / courier. */
  noteDate: Schema.NullOr(IsoDate),
  body: Schema.String,
  updatedAt: Schema.Date,
});
export type DeliveryNote = typeof DeliveryNote.Type;

/** How many weekdays the board shows: this week's and next week's Monday to Friday. */
export const DELIVERY_BOARD_DAYS = 10;

/** An overdue delivery shows in Unscheduled for this many days after it was due. */
export const DELIVERY_BOARD_OVERDUE_DAYS = 92;

export const DeliveryBoard = Schema.Struct({
  /** The weekdays shown, Monday first. */
  days: Schema.Array(IsoDate),
  /** Delivery trips on those days, by day and departure. */
  trips: Schema.Array(DeliveryBoardTrip),
  /** Courier trips on those days, by day and when they were added. */
  courierTrips: Schema.Array(CourierTrip),
  /**
   * Deliveries due by the last day (and not more than `DELIVERY_BOARD_OVERDUE_DAYS` overdue),
   * and any planned for a day, put on Hold or Customer pick-up / courier, or on a trip.
   */
  cards: Schema.Array(DeliveryCard),
  /** Notes in Hold and Customer pick-up / courier, and on the days shown. */
  notes: Schema.Array(DeliveryNote),
  /** Every tag, in order. */
  tags: Schema.Array(DeliveryTag),
});
export type DeliveryBoard = typeof DeliveryBoard.Type;

export const DeliveryBoardPayload = Schema.Struct({
  /** A day in the first week shown; its Monday starts the board. */
  weekOf: IsoDate,
  ...FollowFilters,
});
export type DeliveryBoardPayload = typeof DeliveryBoardPayload.Type;

/** Which delivery: an order line, and its call-off instalment (null for one without). */
const CardKey = {
  salesOrderLineId: RowId,
  callOffSeq: Schema.NullOr(Schema.Int),
};

/**
 * Where on the board: a lane, and on a day its date and its trip of ours or courier trip (none:
 * the day, no trip yet).
 */
const Spot = {
  lane: DeliveryLane,
  date: Schema.optionalKey(IsoDate),
  tripNo: Schema.optionalKey(Schema.NullOr(TripNo)),
  courierTripId: Schema.optionalKey(Schema.NullOr(RowId)),
};

/**
 * A card in a lane's order (Trello card 75). Only deliveries for now: other kinds of card join
 * as more members of a union on `kind`.
 */
export const DeliveryBoardItem = Schema.Struct({
  kind: Schema.Literal("delivery"),
  ...CardKey,
});
export type DeliveryBoardItem = typeof DeliveryBoardItem.Type;

/** The most cards one lane's order lists. */
export const DELIVERY_LANE_ORDER_MAX = 1000;
const LaneOrder = Schema.Array(DeliveryBoardItem).check(
  Schema.isMaxLength(DELIVERY_LANE_ORDER_MAX),
);

/**
 * Put a delivery in a lane. On a day it needs `date`, and goes on `tripNo` (a planned delivery
 * trip on that date), on `courierTripId` (a courier trip on that date) or on the day alone;
 * anywhere else it comes off its trip. A trip takes the whole order line, every instalment of
 * it; a courier trip takes the one delivery. A line on a trip that has left can't move.
 * `order`: the lane's cards as wanted, this one where it was dropped; without it, it goes last
 * (in Unscheduled, among the cards nobody has ordered).
 */
export const MoveDeliveryCardPayload = Schema.Struct({
  ...CardKey,
  ...Spot,
  order: Schema.optionalKey(LaneOrder),
});
export type MoveDeliveryCardPayload = typeof MoveDeliveryCardPayload.Type;

/**
 * Put a lane's cards in order (Trello card 75): `items` as staff see them, top first. On a trip
 * it is the trip's order (a planned trip only). Cards the list leaves out, such as those another
 * filter hides, keep their places between the listed ones; a listed card no longer in the lane
 * is passed over.
 */
export const OrderDeliveryLanePayload = Schema.Struct({
  ...Spot,
  items: LaneOrder,
});
export type OrderDeliveryLanePayload = typeof OrderDeliveryLanePayload.Type;

export const SetDeliveryCardTagsPayload = Schema.Struct({
  ...CardKey,
  tagIds: Schema.Array(RowId),
});
export type SetDeliveryCardTagsPayload = typeof SetDeliveryCardTagsPayload.Type;

/** Set a card's appointment, or clear it with null. */
export const SetDeliveryCardAppointmentPayload = Schema.Struct({
  ...CardKey,
  appointment: Schema.NullOr(
    Schema.Struct({
      from: Schema.NullOr(TimeOfDay),
      to: Schema.NullOr(TimeOfDay),
      note: Schema.Trimmed.check(Schema.isMaxLength(DELIVERY_APPOINTMENT_NOTE_MAX)),
    }),
  ),
});
export type SetDeliveryCardAppointmentPayload = typeof SetDeliveryCardAppointmentPayload.Type;

export const DELIVERY_NOTE_MAX = 500;

/** Add a note (no `noteId`) or change one: its words, or where it sits. */
export const SaveDeliveryNotePayload = Schema.Struct({
  noteId: Schema.optionalKey(RowId),
  lane: DeliveryNoteLane,
  /** Its day, for a note in the `day` lane. */
  date: Schema.optionalKey(IsoDate),
  body: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(DELIVERY_NOTE_MAX)),
});
export type SaveDeliveryNotePayload = typeof SaveDeliveryNotePayload.Type;

export const COURIER_CARRIER_MAX = 100;

/** Add a courier trip on a day (no `courierTripId`), or name its carrier. */
export const SaveCourierTripPayload = Schema.Struct({
  courierTripId: Schema.optionalKey(RowId),
  /** The day, for a new courier trip; a courier trip stays on its day. */
  date: Schema.optionalKey(IsoDate),
  carrier: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(COURIER_CARRIER_MAX))),
});
export type SaveCourierTripPayload = typeof SaveCourierTripPayload.Type;

export class DeliveryBoardRpcs extends RpcGroup.make(
  Rpc.make("deliveryBoard", {
    payload: DeliveryBoardPayload,
    success: DeliveryBoard,
  }),
  Rpc.make("moveDeliveryCard", {
    payload: MoveDeliveryCardPayload,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("orderDeliveryLane", {
    payload: OrderDeliveryLanePayload,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("setDeliveryCardTags", {
    payload: SetDeliveryCardTagsPayload,
    error: NotFound,
  }),
  Rpc.make("setDeliveryCardAppointment", {
    payload: SetDeliveryCardAppointmentPayload,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("listDeliveryTags", {
    success: Schema.Array(DeliveryTag),
  }),
  Rpc.make("saveDeliveryTag", {
    payload: SaveDeliveryTagPayload,
    success: DeliveryTag,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Takes the tag off every card that has it. */
  Rpc.make("deleteDeliveryTag", {
    payload: { tagId: RowId },
    error: NotFound,
  }),
  Rpc.make("saveDeliveryNote", {
    payload: SaveDeliveryNotePayload,
    success: DeliveryNote,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("deleteDeliveryNote", {
    payload: { noteId: RowId },
    error: NotFound,
  }),
  Rpc.make("saveCourierTrip", {
    payload: SaveCourierTripPayload,
    success: CourierTrip,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Its deliveries stay on the day, on no trip. */
  Rpc.make("deleteCourierTrip", {
    payload: { courierTripId: RowId },
    error: NotFound,
  }),
).middleware(Authentication) {}
