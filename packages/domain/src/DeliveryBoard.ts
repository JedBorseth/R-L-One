import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { PalletCount } from "./CollectionTrip.ts";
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
 * The delivery board (docs/transport.md, "Delivery board"): deliveries still owed, in the lanes
 * Unscheduled, Hold and Customer pick-up / courier, or on a weekday of this week or next (on one of
 * its trips, or on the day alone).
 */

/** `day`: planned for a day, with or without a trip. */
export const DeliveryLane = Schema.Literals(["unscheduled", "hold", "pickup", "day"]);
export type DeliveryLane = typeof DeliveryLane.Type;

/** Not Unscheduled, which lists what nobody has planned. */
export const DeliveryNoteLane = Schema.Literals(["hold", "pickup", "day"]);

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

/** A tag staff put on delivery cards, from a list they keep themselves. */
export const DeliveryTag = Schema.Struct({
  tagId: RowId,
  name: Schema.String,
  colour: DeliveryTagColour,
  /** Its BOL starts blind (no RL Packaging), wherever it is made. */
  blind: Schema.Boolean,
  /** The part of the day it stands for, which the BOL and the driver get as the window. */
  deliveryWindow: Schema.NullOr(TagWindow),
});
export type DeliveryTag = typeof DeliveryTag.Type;

/** Without `tagId`, a new tag. */
export const SaveDeliveryTagPayload = Schema.Struct({
  tagId: Schema.optionalKey(RowId),
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(DELIVERY_TAG_NAME_MAX)),
  colour: DeliveryTagColour,
  blind: Schema.optionalKey(Schema.Boolean),
  deliveryWindow: Schema.optionalKey(Schema.NullOr(TagWindow)),
});
export type SaveDeliveryTagPayload = typeof SaveDeliveryTagPayload.Type;

export const DELIVERY_APPOINTMENT_NOTE_MAX = 100;

/** A delivery still owed: a delivery schedule row and where it sits. */
export const DeliveryCard = Schema.Struct({
  ...ScheduleRow.fields,
  /** On a trip it is always `day`, on the trip's date. */
  lane: DeliveryLane,
  /** Its trip's date, else the day it was put on; null off the days. */
  plannedOn: Schema.NullOr(IsoDate),
  /** Null on our own trip or none. */
  courierTripId: Schema.NullOr(RowId),
  /** In the tag list's order. */
  tagIds: Schema.Array(RowId),
  appointment: Schema.NullOr(DeliveryAppointment),
  /** When the customer takes deliveries (`DeliveryWindow`), as a hint. */
  deliveryWindow: Schema.String,
  /** Null for the account's own. */
  deliveryAddressId: Schema.NullOr(RowId),
  /** Null without a call-off. */
  callOffId: Schema.NullOr(RowId),
  /** The quantity no instalment of a call-off line calls off. */
  unscheduled: Schema.Boolean,
  specialInstructions: Schema.String,
  /** The order's lines still to ship, and which of them this is, from 1. */
  orderLineIndex: Schema.Int,
  orderLineCount: Schema.Int,
  /** The delivery address always ships blind. */
  alwaysBlind: Schema.Boolean,
  /** The open draft note (the BOL printed before it ships) it is on. */
  bolDraftNo: Schema.NullOr(RowId),
  /** When that draft was last printed; null if never. */
  bolPrintedAt: Schema.NullOr(Schema.Date),
  bolPrintedBy: Schema.NullOr(Schema.String),
  bolBlind: Schema.Boolean,
  /**
   * Its place in its lane, low first: on a trip, its line's `seq`; elsewhere, where staff dragged
   * it. Null, in no order yet, goes after the rest by due date.
   */
  position: Schema.NullOr(Schema.Int),
});
export type DeliveryCard = typeof DeliveryCard.Type;

export const DeliveryBoardTrip = Schema.Struct({
  tripNo: TripNo,
  tripDate: IsoDate,
  /** Its place among the day's trips, by departure. */
  dayNo: Schema.Int,
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  departAt: Schema.NullOr(TimeOfDay),
  stops: Schema.Int,
  /** Pallet spaces taken where it is fullest, and what the truck holds. */
  spotsUsed: Schema.Int,
  spots: Schema.Int,
  /** In order, for Google Maps directions. Empty for staff without `contacts.view`. */
  route: Schema.Array(RouteStop),
  /** Its driver or truck is on another trip then, or it is back too late. */
  warnings: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type DeliveryBoardTrip = typeof DeliveryBoardTrip.Type;

/**
 * Deliveries a courier takes on a day, as staff group them. The board's alone: on no trips board,
 * load, route or driver's day.
 */
export const CourierTrip = Schema.Struct({
  courierTripId: RowId,
  tripDate: IsoDate,
  /** Its place among the day's courier trips. */
  dayNo: Schema.Int,
  /** Empty until staff say. */
  carrier: Schema.String,
});
export type CourierTrip = typeof CourierTrip.Type;

/** "Trip 1", or "Courier 2". */
export const dayTripName = (trip: { readonly dayNo: number; readonly courierTripId?: number }) =>
  `${trip.courierTripId === undefined ? "Trip" : "Courier"} ${trip.dayNo}`;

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
 * A free-text card staff keep in a lane, such as "pickup 10am ish", among the cards where they drag
 * it.
 */
export const DeliveryNote = Schema.Struct({
  noteId: RowId,
  lane: DeliveryNoteLane,
  /** Null off the days. */
  noteDate: Schema.NullOr(IsoDate),
  tripNo: Schema.NullOr(TripNo),
  courierTripId: Schema.NullOr(RowId),
  /**
   * In the same numbers as a card's `position` (on a trip, among its order lines). Null, in no
   * order yet, goes at the top.
   */
  position: Schema.NullOr(Schema.Int),
  colour: DeliveryNoteColour,
  body: Schema.String,
  updatedAt: Schema.Date,
});
export type DeliveryNote = typeof DeliveryNote.Type;

/**
 * Stops that are not deliveries (docs/transport.md, "Board stops"). A quick stop picks up or drops
 * off something not in the system at an address typed in; a PO pickup fetches a supplier's PO
 * lines. On a delivery trip either is one of its stops, and a PO pickup is its collection stop, so
 * its lines are booked in as on a collection trip.
 */
export const BoardStopKind = TripPickupKind;
export type BoardStopKind = TripPickupKind;

/** Typed in by hand; a PO pickup is made from PO lines. */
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
  /** What is left to collect. */
  toCollectQty: Schema.Number,
  unitCode: Schema.String,
  collected: Schema.Boolean,
});

export const BoardStop = Schema.Struct({
  stopId: RowId,
  kind: BoardStopKind,
  /** On a trip it is always `day`, on the trip's date. */
  lane: DeliveryLane,
  /** Its trip's date, else the day it was put on; null off the days. */
  plannedOn: Schema.NullOr(IsoDate),
  tripNo: Schema.NullOr(TripNo),
  tripStatus: Schema.NullOr(TripStatus),
  /** Its place among the trip's stops (drops and these), from 1; null off a trip. */
  seq: Schema.NullOr(Schema.Int),
  /**
   * In the same numbers as a card's `position`: off a trip, where staff dragged it, null for after
   * the ordered ones; on a trip, its `seq` (after the trip's cards).
   */
  position: Schema.NullOr(Schema.Int),
  /** "6 empty pallets"; "" for a PO pickup (its lines say what). */
  description: Schema.String,
  /** Null for a quick stop. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Typed in, or the supplier address the PO is collected from. */
  address: Schema.String,
  contact: Schema.String,
  phone: Schema.String,
  notes: Schema.String,
  /** Null for none, and for a PO pickup. */
  pallets: Schema.NullOr(Schema.Int),
  location: Schema.NullOr(GeoPoint),
  lines: Schema.Array(BoardStopLine),
  /** When a quick stop was ticked done. A PO pickup is done once its lines are collected. */
  doneAt: Schema.NullOr(Schema.Date),
});
export type BoardStop = typeof BoardStop.Type;

/** This week's and next week's Monday to Friday. */
export const DELIVERY_BOARD_DAYS = 10;

/** How long an overdue delivery stays in Unscheduled. */
export const DELIVERY_BOARD_OVERDUE_DAYS = 92;

/** A BOL not delivered that needs another trip (docs/transport.md, "Not delivered"). */
export const CameBackBol = Schema.Struct({
  despatchNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** Null when it went on none of ours. */
  tripNo: Schema.NullOr(TripNo),
  at: Schema.Date,
  reason: Schema.String,
});
export type CameBackBol = typeof CameBackBol.Type;

/** A BOL taken off a trip after it shipped, on no other yet and not delivered. */
export const OffTripBol = Schema.Struct({
  despatchNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The trip it was taken off (since deleted, maybe), and its day. */
  tripNo: TripNo,
  tripDate: Schema.NullOr(IsoDate),
});
export type OffTripBol = typeof OffTripBol.Type;

export const DeliveryBoard = Schema.Struct({
  /** Monday first. */
  days: Schema.Array(IsoDate),
  /** By day and departure. */
  trips: Schema.Array(DeliveryBoardTrip),
  /** By day and when they were added. */
  courierTrips: Schema.Array(CourierTrip),
  /**
   * Due by the last day (and not more than `DELIVERY_BOARD_OVERDUE_DAYS` overdue), and any staff
   * have put somewhere.
   */
  cards: Schema.Array(DeliveryCard),
  notes: Schema.Array(DeliveryNote),
  /** In a lane, on a day shown, or on one of the trips shown, a trip's in its order. */
  stops: Schema.Array(BoardStop),
  tags: Schema.Array(DeliveryTag),
  /** Each courier trip's deliveries in its order, for Google Maps directions. */
  courierRoutes: Schema.Array(
    Schema.Struct({ courierTripId: RowId, stops: Schema.Array(RouteStop) }),
  ),
  /** This and the next two: whatever the week shown. */
  cameBack: Schema.Array(CameBackBol),
  /** Shipped, taken off one trip and on no other yet. */
  offTrip: Schema.Array(OffTripBol),
  /** What earlier days left behind, latest first. */
  left: Schema.Array(LeftFromDay),
  /** Each trip's BOLs, in its order: a shipped delivery is no longer a card. */
  shipped: Schema.Array(
    Schema.Struct({
      tripNo: TripNo,
      despatchNo: RowId,
      customerCode: Schema.String,
      customerName: Schema.String,
      customerPos: Schema.Array(Schema.String),
      pallets: Schema.Int,
      /** Delivered or came back, so it can't move. */
      done: Schema.Boolean,
    }),
  ),
});
export type DeliveryBoard = typeof DeliveryBoard.Type;

export const DeliveryBoardPayload = Schema.Struct({
  /** Its Monday starts the board. */
  weekOf: IsoDate,
  ...FollowFilters,
});
export type DeliveryBoardPayload = typeof DeliveryBoardPayload.Type;

/** An order line, and its call-off instalment (null for one without). */
const CardKey = {
  salesOrderLineId: RowId,
  callOffSeq: Schema.NullOr(Schema.Int),
};

/** On a day, its date and its trip or courier trip (none: the day alone). */
const StopPlace = {
  lane: DeliveryLane,
  date: Schema.optionalKey(IsoDate),
  tripNo: Schema.optionalKey(Schema.NullOr(TripNo)),
};
const Spot = {
  ...StopPlace,
  courierTripId: Schema.optionalKey(Schema.NullOr(RowId)),
};

/**
 * A card in a lane's order. A trip's order holds its delivery lines and notes: its stops keep the
 * trip's order of stops.
 */
export const DeliveryBoardItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("delivery"), ...CardKey }),
  Schema.Struct({ kind: Schema.Literal("stop"), stopId: RowId }),
  Schema.Struct({ kind: Schema.Literal("note"), noteId: RowId }),
]);
export type DeliveryBoardItem = typeof DeliveryBoardItem.Type;

export const DELIVERY_LANE_ORDER_MAX = 1000;
const LaneOrder = Schema.Array(DeliveryBoardItem).check(
  Schema.isMaxLength(DELIVERY_LANE_ORDER_MAX),
);

/**
 * Put a delivery in a lane. On a day it goes on `tripNo` (a planned trip that day), on
 * `courierTripId` or on the day alone; anywhere else it comes off its trip. A trip takes the whole
 * order line, every instalment of it; a courier trip takes the one delivery. A line on a trip that
 * has left can't move. `order`: the lane's cards as wanted; without it, it goes last (in
 * Unscheduled, among the cards nobody has ordered).
 */
export const MoveDeliveryCardPayload = Schema.Struct({
  ...CardKey,
  ...Spot,
  order: Schema.optionalKey(LaneOrder),
});
export type MoveDeliveryCardPayload = typeof MoveDeliveryCardPayload.Type;

/**
 * `items` as staff see them, top first; on a planned trip it is the trip's order. Cards left out,
 * such as those a filter hides, keep their places between the listed ones; a listed card no longer
 * in the lane is passed over.
 */
export const OrderDeliveryLanePayload = Schema.Struct({
  ...Spot,
  items: LaneOrder,
});
export type OrderDeliveryLanePayload = typeof OrderDeliveryLanePayload.Type;

/**
 * Only what changed, never the whole set: a set made from an older look at the card would take off
 * a tag put on since.
 */
export const SetDeliveryCardTagsPayload = Schema.Struct({
  ...CardKey,
  add: Schema.Array(RowId),
  remove: Schema.Array(RowId),
});
export type SetDeliveryCardTagsPayload = typeof SetDeliveryCardTagsPayload.Type;

/** Null clears it. */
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
 * Add a note (no `noteId`) or change one. A new note, or one put somewhere else, goes at the top
 * there; one that stays keeps its place. Without `colour` a new note is yellow and a changed one
 * keeps its colour.
 */
export const SaveDeliveryNotePayload = Schema.Struct({
  noteId: Schema.optionalKey(RowId),
  lane: DeliveryNoteLane,
  /** For the `day` lane. */
  date: Schema.optionalKey(IsoDate),
  tripNo: Schema.optionalKey(Schema.NullOr(TripNo)),
  courierTripId: Schema.optionalKey(Schema.NullOr(RowId)),
  colour: Schema.optionalKey(DeliveryNoteColour),
  body: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(DELIVERY_NOTE_MAX)),
});
export type SaveDeliveryNotePayload = typeof SaveDeliveryNotePayload.Type;

/**
 * Put a note somewhere, as `MoveDeliveryCardPayload` puts a delivery, but never in Unscheduled.
 * Without `order` it goes at the top. On a trip of ours the order is the trip's, so a trip that has
 * left takes none.
 */
export const MoveDeliveryNotePayload = Schema.Struct({
  noteId: RowId,
  ...Spot,
  order: Schema.optionalKey(LaneOrder),
});
export type MoveDeliveryNotePayload = typeof MoveDeliveryNotePayload.Type;

/**
 * Add a quick stop (no `stopId`) or change one's details. Contact and phone are for the driver;
 * `location` comes with an address picked from a customer or supplier, and puts the stop on the
 * trip's clock.
 */
export const SaveQuickStopPayload = Schema.Struct({
  stopId: Schema.optionalKey(RowId),
  kind: QuickStopKind,
  description: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
  address: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
  contact: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(100))),
  phone: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(40))),
  notes: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(500))),
  pallets: Schema.optionalKey(Schema.NullOr(PalletCount)),
  location: Schema.optionalKey(Schema.NullOr(GeoPoint)),
  ...StopPlace,
});
export type SaveQuickStopPayload = typeof SaveQuickStopPayload.Type;

/**
 * One PO pickup is made per supplier and collection address. Each line must have something left to
 * collect and not be on a trip that has left; one on a planned trip, or another PO pickup, moves
 * here.
 */
export const AddPoPickupPayload = Schema.Struct({
  poLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  notes: Schema.optionalKey(Schema.Trimmed.check(Schema.isMaxLength(500))),
  ...StopPlace,
});
export type AddPoPickupPayload = typeof AddPoPickupPayload.Type;

/**
 * Put a stop in a lane, on a day, or at the end of a planned trip's stops. A stop on a trip that
 * has left can't move; a PO pickup with a line collected can't come off its trip. `order`: as
 * `MoveDeliveryCardPayload`'s, not on a trip.
 */
export const MoveBoardStopPayload = Schema.Struct({
  stopId: RowId,
  ...StopPlace,
  order: Schema.optionalKey(LaneOrder),
});
export type MoveBoardStopPayload = typeof MoveBoardStopPayload.Type;

export const COURIER_CARRIER_MAX = 100;

/** Without `courierTripId`, a new one. */
export const SaveCourierTripPayload = Schema.Struct({
  courierTripId: Schema.optionalKey(RowId),
  /** For a new one; it stays on its day. */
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
  /** Off its trip too. Refused once anything at it was collected. */
  Rpc.make("deleteBoardStop", {
    payload: { stopId: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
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
