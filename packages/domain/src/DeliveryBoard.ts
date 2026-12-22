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

/** Labels staff put on a delivery card, as they did on the Trello board. */
export const DeliveryLabel = Schema.Literals(["rush", "appointment"]);
export type DeliveryLabel = typeof DeliveryLabel.Type;

export const DELIVERY_LABEL_LABELS: Record<DeliveryLabel, string> = {
  rush: "Rush",
  appointment: "Appointment",
};

/** A delivery still owed, as a card on the board: a delivery schedule row and where it sits. */
export const DeliveryCard = Schema.Struct({
  ...ScheduleRow.fields,
  /** On a trip it is always `day`, on the trip's date. */
  lane: DeliveryLane,
  /** The day it goes: its trip's date, else the day it was put on; null off the days. */
  plannedOn: Schema.NullOr(IsoDate),
  labels: Schema.Array(DeliveryLabel),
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
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  driverName: Schema.NullOr(Schema.String),
  departAt: Schema.NullOr(TimeOfDay),
  /** Despatches on it (stops). */
  stops: Schema.Int,
  /** Pallet spaces taken where it is fullest, and what the truck holds. */
  spotsUsed: Schema.Int,
  spots: Schema.Int,
});
export type DeliveryBoardTrip = typeof DeliveryBoardTrip.Type;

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
  /**
   * Deliveries due by the last day (and not more than `DELIVERY_BOARD_OVERDUE_DAYS` overdue),
   * and any planned for a day, put on Hold or Customer pick-up / courier, or on a trip.
   */
  cards: Schema.Array(DeliveryCard),
  /** Notes in Hold and Customer pick-up / courier, and on the days shown. */
  notes: Schema.Array(DeliveryNote),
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

/** Where on the board: a lane, and on a day its date and trip (none: the day, no trip yet). */
const Spot = {
  lane: DeliveryLane,
  date: Schema.optionalKey(IsoDate),
  tripNo: Schema.optionalKey(Schema.NullOr(TripNo)),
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
 * trip on that date) or on the day alone; anywhere else it comes off its trip. A trip takes the
 * whole order line, every instalment of it. A line on a trip that has left can't move.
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

export const SetDeliveryCardLabelsPayload = Schema.Struct({
  ...CardKey,
  labels: Schema.Array(DeliveryLabel),
});
export type SetDeliveryCardLabelsPayload = typeof SetDeliveryCardLabelsPayload.Type;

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
  Rpc.make("setDeliveryCardLabels", {
    payload: SetDeliveryCardLabelsPayload,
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
).middleware(Authentication) {}
