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
import { DeliveryAppointment, TagWindow } from "./DeliveryPlan.ts";
import { ScheduleRow } from "./DeliverySchedule.ts";
import { GeoPoint } from "./Geo.ts";
import { PurchaseOrderType } from "./Purchasing.ts";
import { TimeOfDay } from "./Transport.ts";
import { LeftFromDay, RouteStop, TripNo, TripPickupKind, TripStatus } from "./Trip.ts";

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
  /** The delivery ships blind: its BOL starts blind (no RL Packaging), wherever it is made. */
  blind: Schema.Boolean,
  /** The part of the day it stands for, which the BOL and the driver get as the window. */
  deliveryWindow: Schema.NullOr(TagWindow),
});
export type DeliveryTag = typeof DeliveryTag.Type;

/** Add a tag (no `tagId`) or change one. */
export const SaveDeliveryTagPayload = Schema.Struct({
  tagId: Schema.optionalKey(RowId),
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(DELIVERY_TAG_NAME_MAX)),
  colour: DeliveryTagColour,
  blind: Schema.optionalKey(Schema.Boolean),
  deliveryWindow: Schema.optionalKey(Schema.NullOr(TagWindow)),
});
export type SaveDeliveryTagPayload = typeof SaveDeliveryTagPayload.Type;

export const DELIVERY_APPOINTMENT_NOTE_MAX = 100;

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
  /** The order's special instructions; "" when it has none. */
  specialInstructions: Schema.String,
  /** The order's lines still to ship, and which of them this is, from 1 ("Line 1 of 3"). */
  orderLineIndex: Schema.Int,
  orderLineCount: Schema.Int,
  /** The delivery address always ships blind: its BOL starts blind. */
  alwaysBlind: Schema.Boolean,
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
  /**
   * The places it calls at, in order, for its Google Maps directions (Trello card 82). Empty for
   * staff without `contacts.view`.
   */
  route: Schema.Array(RouteStop),
  /** Its driver or truck is on another trip then, or it is back after trucks should be. */
  warnings: Schema.optionalKey(Schema.Array(Schema.String)),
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

/** The colours a note can take (Trello card 81); yellow, a sticky note's, to start. */
export const DeliveryNoteColour = Schema.Literals([
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
  "grey",
]);
export type DeliveryNoteColour = typeof DeliveryNoteColour.Type;

export const DELIVERY_NOTE_COLOURS: Record<DeliveryNoteColour, string> = {
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  pink: "Pink",
  purple: "Purple",
  grey: "Grey",
};

/**
 * A free-text card staff keep in a lane, such as "pickup 10am ish" on a day. It sits among the
 * cards where staff drag it (Trello card 81): in a holding lane, on a day, or on one of the
 * day's trips or courier trips.
 */
export const DeliveryNote = Schema.Struct({
  noteId: RowId,
  lane: DeliveryNoteLane,
  /** Its day; null in Hold or Customer pick-up / courier. */
  noteDate: Schema.NullOr(IsoDate),
  /** The trip of ours on its day it sits on; null for none. */
  tripNo: Schema.NullOr(TripNo),
  /** The courier trip on its day it sits on; null for none. */
  courierTripId: Schema.NullOr(RowId),
  /**
   * Its place among the cards where it sits, in the same numbers as a card's `position` (on a
   * trip, among the trip's order lines). Null when nobody has put it in order: at the top.
   */
  position: Schema.NullOr(Schema.Int),
  colour: DeliveryNoteColour,
  body: Schema.String,
  updatedAt: Schema.Date,
});
export type DeliveryNote = typeof DeliveryNote.Type;

/**
 * Stops on the board that are not deliveries (Trello card 77; docs/transport.md, "Board
 * stops"). A quick stop picks up or drops off something not in the system ("6 empty pallets",
 * "sample to ZZ Co") at an address typed in. A PO pickup fetches a supplier's purchase order
 * lines (a sundry or board PO, say). Either sits in a lane or on a day like a delivery, or on a
 * delivery trip among its drops, where it is one of the trip's stops: on its pick list, drop
 * list and in driver mode. A PO pickup on a trip is that trip's collection stop, so its lines
 * are collected and booked in as on a collection trip.
 */
export const BoardStopKind = TripPickupKind;
export type BoardStopKind = TripPickupKind;

/** The kinds staff type in by hand; a PO pickup is made from PO lines. */
export const QuickStopKind = Schema.Literals(["pickup", "dropoff"]);
export type QuickStopKind = typeof QuickStopKind.Type;

/** A PO line a PO pickup fetches. */
export const BoardStopLine = Schema.Struct({
  poLineId: RowId,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  poType: PurchaseOrderType,
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** What is left to collect of the line. */
  toCollectQty: Schema.Number,
  unitCode: Schema.String,
  /** Collected by the trip it is on. */
  collected: Schema.Boolean,
});
export type BoardStopLine = typeof BoardStopLine.Type;

export const BoardStop = Schema.Struct({
  stopId: RowId,
  kind: BoardStopKind,
  /** On a trip it is always `day`, on the trip's date. */
  lane: DeliveryLane,
  /** The day it goes: its trip's date, else the day it was put on; null off the days. */
  plannedOn: Schema.NullOr(IsoDate),
  tripNo: Schema.NullOr(TripNo),
  tripStatus: Schema.NullOr(TripStatus),
  /** Its place in the trip's order of stops (drops and these), from 1; null off a trip. */
  seq: Schema.NullOr(Schema.Int),
  /**
   * Its place in its lane among the delivery cards (Trello card 75), low first, in the same
   * numbers as a card's `position`: off a trip, where staff dragged it, null for after the
   * ordered ones; on a trip, its `seq` (after the trip's cards on the board).
   */
  position: Schema.NullOr(Schema.Int),
  /** "6 empty pallets"; for a PO pickup, "" (its lines say what). */
  description: Schema.String,
  /** The supplier a PO pickup fetches from; null for a quick stop. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Where: the address typed in, or the supplier address the PO is collected from. */
  address: Schema.String,
  contact: Schema.String,
  phone: Schema.String,
  notes: Schema.String,
  /** Pallets a quick stop picks up or drops off; null for none (and for a PO pickup). */
  pallets: Schema.NullOr(Schema.Int),
  location: Schema.NullOr(GeoPoint),
  lines: Schema.Array(BoardStopLine),
  /** A quick stop ticked done; null until then. A PO pickup is done once its lines are collected. */
  doneAt: Schema.NullOr(Schema.Date),
});
export type BoardStop = typeof BoardStop.Type;

/** How many weekdays the board shows: this week's and next week's Monday to Friday. */
export const DELIVERY_BOARD_DAYS = 10;

/** An overdue delivery shows in Unscheduled for this many days after it was due. */
export const DELIVERY_BOARD_OVERDUE_DAYS = 92;

/** A BOL that was not delivered and needs another trip (docs/transport.md, "Not delivered"). */
export const CameBackBol = Schema.Struct({
  despatchNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The trip it came back from; null when it went on none of ours. */
  tripNo: Schema.NullOr(TripNo),
  /** When the driver gave it up. */
  at: Schema.Date,
  reason: Schema.String,
});
export type CameBackBol = typeof CameBackBol.Type;

/** A BOL taken off a trip after it shipped and on no other yet, not delivered. */
export const OffTripBol = Schema.Struct({
  despatchNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The trip it was taken off (deleted, it may be), and the day that trip was for. */
  tripNo: TripNo,
  tripDate: Schema.NullOr(IsoDate),
});
export type OffTripBol = typeof OffTripBol.Type;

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
  /**
   * Stops that are not deliveries: quick stops and PO pickups in a lane, on a day shown, or on
   * one of the trips shown (each trip's collection stops too), a trip's in its order.
   */
  stops: Schema.Array(BoardStop),
  /** Every tag, in order. */
  tags: Schema.Array(DeliveryTag),
  /** Each courier trip's deliveries in its order, for Google Maps directions (card 82). */
  courierRoutes: Schema.Array(
    Schema.Struct({ courierTripId: RowId, stops: Schema.Array(RouteStop) }),
  ),
  /** BOLs that came back undelivered and are on no other trip yet, whatever the week shown. */
  cameBack: Schema.Array(CameBackBol),
  /** BOLs shipped, not on a trip: taken off one and on no other yet, whatever the week shown. */
  offTrip: Schema.Array(OffTripBol),
  /** What the days before today left behind, latest first, whatever the week shown. */
  left: Schema.Array(LeftFromDay),
  /** Each delivery trip's BOLs, in its order: a shipped delivery is no longer a card. */
  shipped: Schema.Array(
    Schema.Struct({
      tripNo: TripNo,
      despatchNo: RowId,
      customerCode: Schema.String,
      customerName: Schema.String,
      customerPos: Schema.Array(Schema.String),
      pallets: Schema.Int,
      /** It has its outcome (delivered, or came back), so it can't move. */
      done: Schema.Boolean,
    }),
  ),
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
 * A card in a lane's order (Trello card 75): a delivery, a stop that is not one (Trello card
 * 77; docs/transport.md, "Board stops"), or a note (Trello card 81). On a trip the order is the
 * trip's delivery lines and its notes: its stops keep the trip's order of stops.
 */
export const DeliveryBoardItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("delivery"), ...CardKey }),
  Schema.Struct({ kind: Schema.Literal("stop"), stopId: RowId }),
  Schema.Struct({ kind: Schema.Literal("note"), noteId: RowId }),
]);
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

/**
 * Tick and untick a card's tags. Only what changed, never the whole set: a set made from an older
 * look at the card would take off a tag put on since (Blind ship, once).
 */
export const SetDeliveryCardTagsPayload = Schema.Struct({
  ...CardKey,
  add: Schema.Array(RowId),
  remove: Schema.Array(RowId),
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

/**
 * Add a note (no `noteId`) or change one: its words, its colour, or where it sits. On a day it
 * may go on `tripNo` (one of our trips that day) or `courierTripId` (a courier trip that day).
 * A new note, or one put somewhere else, goes at the top there; one that stays keeps its place.
 * Without `colour` a new note is yellow and a changed one keeps its colour.
 */
export const SaveDeliveryNotePayload = Schema.Struct({
  noteId: Schema.optionalKey(RowId),
  lane: DeliveryNoteLane,
  /** Its day, for a note in the `day` lane. */
  date: Schema.optionalKey(IsoDate),
  tripNo: Schema.optionalKey(Schema.NullOr(TripNo)),
  courierTripId: Schema.optionalKey(Schema.NullOr(RowId)),
  colour: Schema.optionalKey(DeliveryNoteColour),
  body: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(DELIVERY_NOTE_MAX)),
});
export type SaveDeliveryNotePayload = typeof SaveDeliveryNotePayload.Type;

/**
 * Put a note somewhere on the board (Trello card 81), as `MoveDeliveryCardPayload` puts a
 * delivery: a holding lane but Unscheduled, a day, or a trip or courier trip of the day.
 * `order`: the cards where it goes as wanted, this one where it was dropped; without it, it goes
 * at the top. On a trip of ours the order is the trip's, so a trip that has left takes none.
 */
export const MoveDeliveryNotePayload = Schema.Struct({
  noteId: RowId,
  ...Spot,
  order: Schema.optionalKey(LaneOrder),
});
export type MoveDeliveryNotePayload = typeof MoveDeliveryNotePayload.Type;

/** Where a stop goes, as `MoveDeliveryCardPayload` puts a delivery. */
const StopPlace = {
  lane: DeliveryLane,
  date: Schema.optionalKey(IsoDate),
  tripNo: Schema.optionalKey(Schema.NullOr(TripNo)),
};

/**
 * Add a quick stop (no `stopId`, placed by `lane`, `date` and `tripNo`) or change one's
 * details. Contact and phone are for the driver; `location` comes with an address picked from
 * a customer or supplier on the map, and puts the stop on the trip's clock.
 */
export const SaveQuickStopPayload = Schema.Struct({
  stopId: Schema.optionalKey(RowId),
  kind: QuickStopKind,
  description: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
  address: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
  contact: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(100))),
  phone: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(40))),
  notes: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(500))),
  pallets: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))),
  ),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
  ...StopPlace,
});
export type SaveQuickStopPayload = typeof SaveQuickStopPayload.Type;

/**
 * Put PO lines on the board for pickup: one PO pickup per supplier and collection address,
 * placed by `lane`, `date` and `tripNo`. Each line must have something left to collect and not
 * be on a trip that has left; one on a planned trip, or another PO pickup, moves here.
 */
export const AddPoPickupPayload = Schema.Struct({
  poLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  notes: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(500))),
  ...StopPlace,
});
export type AddPoPickupPayload = typeof AddPoPickupPayload.Type;

/**
 * Put a stop in a lane, on a day, or on a planned delivery trip of that day (at the end of
 * its stops). A stop on a trip that has left can't move; a PO pickup with a line collected
 * can't come off its trip. `order`: the lane's cards as wanted, this one where it was dropped
 * (as `MoveDeliveryCardPayload`'s; not on a trip); without it, it goes last.
 */
export const MoveBoardStopPayload = Schema.Struct({
  stopId: RowId,
  ...StopPlace,
  order: Schema.optionalKey(LaneOrder),
});
export type MoveBoardStopPayload = typeof MoveBoardStopPayload.Type;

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
  Rpc.make("moveDeliveryNote", {
    payload: MoveDeliveryNotePayload,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("deleteDeliveryNote", {
    payload: { noteId: RowId },
    error: NotFound,
  }),
  Rpc.make("saveQuickStop", {
    payload: SaveQuickStopPayload,
    success: BoardStop,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("addPoPickup", {
    payload: AddPoPickupPayload,
    success: Schema.Array(BoardStop),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("moveBoardStop", {
    payload: MoveBoardStopPayload,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Take a stop off the board (and its trip). Refused once anything at it was collected. */
  Rpc.make("deleteBoardStop", {
    payload: { stopId: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Tick a quick stop done, or not done after all. */
  Rpc.make("setBoardStopDone", {
    payload: { stopId: RowId, done: Schema.Boolean },
    error: Schema.Union([NotFound, InvalidState]),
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
