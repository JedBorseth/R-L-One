import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { PalletCount, TripCollection } from "./CollectionTrip.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  LIMITS,
  ListPage,
  NotFound,
  PageRequest,
  PrintedAddress,
  RowId,
  ValidationFailed,
  within,
} from "./Common.ts";
import { DeliveryRestriction } from "./Customer.ts";
import { DeliveryOutcome, DeliveryWindow, OrderInstructions, StopDelivery } from "./Delivery.ts";
import { DeliveryAppointment } from "./DeliveryPlan.ts";
import { GeoPoint, type MapStop, mapsRouteUrls } from "./Geo.ts";
import { TimeOfDay, TransportCode } from "./Transport.ts";

/**
 * Trips: one truck's run from the plant through ordered stops and back (docs/transport.md,
 * "Trips"). A stop is a despatch going on our own truck. An optional field here is missing on a day
 * a driver's phone kept from an older version.
 */

export const TripNo = RowId;

export const tripLabel = (tripNo: number): string => `RT-${tripNo}`;

/** `dispatched`: the truck has left, and the trip is locked. `done`: back at the plant. */
export const TripStatus = Schema.Literals(["planned", "dispatched", "done"]);
export type TripStatus = typeof TripStatus.Type;

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  planned: "Planned",
  dispatched: "Out",
  done: "Done",
};

export const StopLine = Schema.Struct({
  despatchLineId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
});
export type StopLine = typeof StopLine.Type;

/**
 * On a trip or waiting for one. Staff without `contacts.view` get the address's name only, no
 * location, and the notes without phone numbers or emails.
 */
export const TripStop = Schema.Struct({
  despatchNo: RowId,
  despatchDate: IsoDate,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The customer's purchase orders on the BOL. */
  customerPos: Schema.Array(Schema.String),
  /** The delivery address, or the account's own. */
  deliverTo: PrintedAddress,
  /** Null for the account's own address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  location: Schema.NullOr(GeoPoint),
  deliveryWindow: DeliveryWindow,
  /** From the delivery board, as the BOL was made. */
  appointment: Schema.optionalKey(Schema.NullOr(DeliveryAppointment)),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
  callAhead: Schema.Boolean,
  callAheadNote: Schema.String,
  deliveryInstructions: Schema.String,
  orderInstructions: Schema.Array(OrderInstructions),
  /** For the driver alone: on no BOL or invoice. */
  driverNote: Schema.optionalKey(Schema.String),
  pallets: Schema.Int,
  /** Floor spots: set by hand on the trip (`spotsSet`), or its pallet count. */
  spots: Schema.Int,
  spotsSet: Schema.Boolean,
  /**
   * Gross lb: what the BOL records, else an estimate from its lines (docs/transport.md, "Estimated
   * weights"); null for neither.
   */
  weightLb: Schema.NullOr(Schema.Number),
  weightEstimated: Schema.Boolean,
  /** Null until the customer was called ahead. */
  calledAt: Schema.NullOr(Schema.Date),
  /** The driver's record; null until it is delivered. */
  delivery: Schema.NullOr(StopDelivery),
  /**
   * It came back from an earlier trip and has not been delivered since. Null on that trip itself,
   * where `delivery` says it was not delivered.
   */
  cameBack: Schema.NullOr(StopDelivery),
  /** The trip it was taken off after it shipped, while it is on no other and not delivered. */
  offTripNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  /**
   * On the trip it came back from: where the BOL has gone since, so it can't be delivered here
   * after all (null while nowhere). `tripNo` is null when it went out on no trip of ours; `outcome`
   * until its delivery is recorded.
   */
  wentAgain: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        tripNo: Schema.NullOr(Schema.Int),
        delivered: Schema.Boolean,
        outcome: Schema.optionalKey(Schema.NullOr(DeliveryOutcome)),
      }),
    ),
  ),
  /** The delivery address's, else the account's. */
  restrictions: Schema.Array(DeliveryRestriction),
  /** A planned trip one of its order lines was planned onto. */
  plannedTripNo: Schema.NullOr(Schema.Int),
  /** What is on the BOL, to say at the door which line came up short. */
  lines: Schema.optionalKey(Schema.Array(StopLine)),
  /** Whoever receives it may see the consignee, never the customer or us. */
  blind: Schema.optionalKey(Schema.Boolean),
  /**
   * It came back undelivered and stays only as what happened on the trip. Nothing prints for it.
   */
  cancelled: Schema.optionalKey(Schema.Boolean),
  /**
   * A drop-ship, so it needs no truck of ours. One put on a trip before that was known stays there
   * until it is taken off.
   */
  supplierDelivers: Schema.optionalKey(Schema.Boolean),
});
export type TripStop = typeof TripStop.Type;

/**
 * An open order line planned onto a trip before it ships: the whole of what it still owes. It
 * leaves the trip when it is despatched in full, or the trip is deleted or done.
 */
export const TripLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The line's, else the order's. */
  customerPo: Schema.String,
  deliverTo: PrintedAddress,
  partNo: Schema.String,
  description: Schema.String,
  /** When its next delivery is due. */
  dueOn: IsoDate,
  /** From the delivery board (`deliveryPlanOf`). */
  deliveryWindow: DeliveryWindow,
  appointment: Schema.NullOr(DeliveryAppointment),
  tags: Schema.Array(Schema.String),
  /** Still to ship. */
  quantity: Schema.Number,
  /** The quantity over the spec's pallet quantity, at least one. */
  pallets: Schema.Int,
  /** Estimated gross lb, pallets included; null when the item's board has no weight. */
  weightLb: Schema.NullOr(Schema.Number),
  worksOrderNo: Schema.NullOr(RowId),
  specialInstructions: Schema.String,
  restrictions: Schema.Array(DeliveryRestriction),
  /** Null when the address is not on the map. */
  location: Schema.NullOr(GeoPoint),
});
export type TripLine = typeof TripLine.Type;

/**
 * The restrictions `truck` does not meet. The others (40 ft trailer, pallet truck, 24-hour booking)
 * are for the office to arrange, so they show on the stop but are not checked.
 */

export const unmetRestrictions = (
  truck: { readonly tailLift: boolean; readonly shortVehicle: boolean },
  restrictions: ReadonlyArray<DeliveryRestriction>,
): ReadonlyArray<DeliveryRestriction> =>
  restrictions.filter(
    (r) => (r === "tail_lift" && !truck.tailLift) || (r === "short_vehicle" && !truck.shortVehicle),
  );

/** A stop or planned line the trip's truck can't deliver as its site asks. */
export const RestrictionProblem = Schema.Struct({
  despatchNo: Schema.NullOr(RowId),
  salesOrderLineId: Schema.NullOr(RowId),
  /** For the warning. */
  customerName: Schema.String,
  restriction: DeliveryRestriction,
});
export type RestrictionProblem = typeof RestrictionProblem.Type;

export const TripStopOnTrip = Schema.Struct({
  ...TripStop.fields,
  seq: Schema.Int,
  /**
   * Estimated, HH:MM; null without a location or the plant's. On a trip that is out it follows the
   * deliveries recorded so far.
   */
  arriveAt: Schema.NullOr(Schema.String),
  /** Estimated road km from the previous stop. */
  legKm: Schema.NullOr(Schema.Number),
  /** How long after the delivery window closes; 0 once its outcome is recorded. */
  lateMinutes: Schema.Int,
});
export type TripStopOnTrip = typeof TripStopOnTrip.Type;

/**
 * `collect`: a supplier's PO lines. `pickup` and `dropoff`: quick stops staff add by hand for
 * something not in the system (6 empty pallets, a sample).
 */
export const TripPickupKind = Schema.Literals(["collect", "pickup", "dropoff"]);
export type TripPickupKind = typeof TripPickupKind.Type;

export const TRIP_PICKUP_KIND_LABELS: Record<TripPickupKind, string> = {
  collect: "PO pickup",
  pickup: "Pick up",
  dropoff: "Drop off",
};

/**
 * A stop among the trip's drops that is not a delivery: a collection stop (docs/transport.md,
 * "Collection stops"), whose lines are collected and booked in as on a collection trip, or a quick
 * stop ("Board stops"), which the driver ticks done.
 */
export const TripPickup = Schema.Struct({
  pickupId: RowId,
  kind: TripPickupKind,
  /** Delivery stops before it: 0 is before the first drop, `stops.length` after the last. */
  afterStops: Schema.Int,
  /** Null for a quick stop. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Null for the supplier's own (or a quick stop). */
  supplierAddressId: Schema.NullOr(RowId),
  /** The supplier's address, or a quick stop's as typed (its lines). */
  collectFrom: PrintedAddress,
  /** Null when not on the map: then its time is not estimated. */
  location: Schema.NullOr(GeoPoint),
  /** A quick stop's "6 empty pallets"; "" for a collection stop. */
  description: Schema.String,
  notes: Schema.String,
  /** In order; none at a quick stop. */
  collections: Schema.Array(TripCollection),
  /** Picked up, or dropped off at a quick drop-off. */
  pallets: Schema.Int,
  /** Estimated lb; null when any of it is unknown, and at a quick stop. */
  weightLb: Schema.NullOr(Schema.Number),
  /** When a quick stop was ticked done. */
  doneAt: Schema.NullOr(Schema.Date),
  /** Estimated, HH:MM; null without a location or the plant's. */
  arriveAt: Schema.NullOr(Schema.String),
  /** Estimated road km from the previous stop. */
  legKm: Schema.NullOr(Schema.Number),
});
export type TripPickup = typeof TripPickup.Type;

/**
 * Another trip of the day that has this one's driver on a different truck, or its truck, at the
 * same time.
 */
export const TripClash = Schema.Struct({
  kind: Schema.Literals(["driver", "truck"]),
  /** The driver's or the truck's. */
  name: Schema.String,
  tripNo: TripNo,
  truckName: Schema.String,
  leavesAt: Schema.String,
  backAt: Schema.String,
  /** It has left already. */
  out: Schema.Boolean,
});
export type TripClash = typeof TripClash.Type;

export const Trip = Schema.Struct({
  tripNo: TripNo,
  tripDate: IsoDate,
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  floorSpots: Schema.Int,
  /** It takes `floorSpots` × `stackHigh` pallets. */
  stackHigh: Schema.Int,
  maxWeightLb: Schema.Number,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  /** Null for the trip settings' first departure. */
  departAt: Schema.NullOr(TimeOfDay),
  notes: Schema.String,
  stops: Schema.Array(TripStopOnTrip),
  /** Not shipped yet. */
  lines: Schema.Array(TripLine),
  /** In order. */
  pickups: Schema.Array(TripPickup),
  /**
   * Pallet spaces taken where the truck is fullest: all it leaves with, less each drop and plus
   * each pick-up along the way.
   */
  spotsUsed: Schema.Int,
  /** In lb where the truck is heaviest, counted as `spotsUsed` is. */
  weightLb: Schema.Number,
  /** Some of `weightLb` is not recorded on a BOL. */
  weightEstimated: Schema.Boolean,
  /** With no weight, recorded or estimated, so `weightLb` may be short. */
  stopsWithoutWeight: Schema.Int,
  /** Planned order lines and PO lines to collect with no estimate, which count as nothing too. */
  linesWithoutWeight: Schema.Int,
  restrictionProblems: Schema.Array(RestrictionProblem),
  /** Null until the plant and one of its stops are on the map. */
  estimate: Schema.NullOr(
    Schema.Struct({
      leavesAt: Schema.String,
      backAt: Schema.String,
      totalKm: Schema.Number,
      /** Stops still to be made that will miss their window. */
      lateStops: Schema.Int,
      /** `backAt` is after midnight. */
      backNextDay: Schema.optionalKey(Schema.Boolean),
      /** `TransportSettings.dayEndsAt`, and how far past it this is. */
      dayEndsAt: Schema.optionalKey(Schema.String),
      overMinutes: Schema.optionalKey(Schema.Int),
    }),
  ),
  /** Trips of the day that want the same driver or truck at the same time. */
  clashes: Schema.optionalKey(Schema.Array(TripClash)),
  dispatchedAt: Schema.NullOr(Schema.Date),
  doneAt: Schema.NullOr(Schema.Date),
});
export type Trip = typeof Trip.Type;

/** "2 h 5 min", "45 min". */
export const minutesText = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return [...(h > 0 ? [`${h} h`] : []), ...(m > 0 || h === 0 ? [`${m} min`] : [])].join(" ");
};

/** Null for a trip back in time. */
export const dayEndText = (back: {
  readonly backAt: string;
  readonly backNextDay?: boolean | undefined;
  readonly dayEndsAt?: string | undefined;
  readonly overMinutes?: number | undefined;
}): string | null =>
  !back.overMinutes || back.dayEndsAt === undefined
    ? null
    : `Back at ${back.backAt}${back.backNextDay ? " the next day" : ""}, ${minutesText(back.overMinutes)} after trucks should be back (${back.dayEndsAt}).`;

export const tripClashText = (
  trip: { readonly tripNo: number; readonly truckName: string },
  clash: TripClash,
): string => {
  const when = clash.out
    ? `which is out until about ${clash.backAt}`
    : `${clash.leavesAt} to ${clash.backAt}`;
  return clash.kind === "driver"
    ? `${clash.name} is on two trucks at once: ${tripLabel(trip.tripNo)} (${trip.truckName}) and ${tripLabel(clash.tripNo)} (${clash.truckName}, ${when}).`
    : `${clash.name} is on two trips at once: ${tripLabel(trip.tripNo)} and ${tripLabel(clash.tripNo)} (${when}).`;
};

/** Its driver or truck is on another trip, or it is back too late. */
export const tripWarnings = (trip: Trip): ReadonlyArray<string> => {
  const late = trip.estimate && trip.status !== "done" ? dayEndText(trip.estimate) : null;
  return [
    ...(trip.clashes ?? []).map((clash) => tripClashText(trip, clash)),
    ...(late === null ? [] : [late]),
  ];
};

/**
 * What a day before today left behind (docs/transport.md, "Left from earlier days"): BOLs shipped
 * on our own truck that never went on a trip, and trips not finished.
 */
export const LeftFromDay = Schema.Struct({
  date: IsoDate,
  loads: Schema.Int,
  tripsOut: Schema.Int,
  /** With something on them, and never left. */
  tripsNotStarted: Schema.Int,
});
export type LeftFromDay = typeof LeftFromDay.Type;

/** How far back a BOL on no trip is looked for: an older one is taken as delivered. */
export const LEFT_LOADS_DAYS = 14;

/** One day: its trips, and the own-truck despatches of that date on none. */
export const TripBoard = Schema.Struct({
  date: IsoDate,
  trips: Schema.Array(Trip),
  /**
   * Also, whatever its ship date, any that came back undelivered on or before the day, and any
   * taken off a trip after it shipped (`offTripNo`).
   */
  waiting: Schema.Array(TripStop),
  /** Latest first. Only on today's board. */
  left: Schema.Array(LeftFromDay),
});
export type TripBoard = typeof TripBoard.Type;

export const CreateTripPayload = Schema.Struct({
  tripDate: IsoDate,
  truckCode: TransportCode,
  /** Defaults to the truck's usual driver; null for none yet. */
  driverCode: Schema.optionalKey(Schema.NullOr(TransportCode)),
  departAt: Schema.optionalKey(Schema.NullOr(TimeOfDay)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  /** In order. */
  despatchNos: Schema.optionalKey(Schema.Array(RowId)),
});
export type CreateTripPayload = typeof CreateTripPayload.Type;

/** Only a planned trip changes. */
export const UpdateTripPayload = Schema.Struct({
  tripNo: TripNo,
  truckCode: Schema.optionalKey(TransportCode),
  driverCode: Schema.optionalKey(Schema.NullOr(TransportCode)),
  departAt: Schema.optionalKey(Schema.NullOr(TimeOfDay)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
});
export type UpdateTripPayload = typeof UpdateTripPayload.Type;

export const TripStopInput = Schema.Struct({
  despatchNo: RowId,
  /** Floor spots; null or left out uses the pallet count. */
  spots: Schema.optionalKey(Schema.NullOr(PalletCount)),
});

/**
 * The trip's stops in driving order, replacing those it had: confirmed despatches going on our own
 * truck and on no other trip.
 */
export const SetTripStopsPayload = Schema.Struct({
  tripNo: TripNo,
  stops: Schema.Array(TripStopInput),
  /**
   * Each collection stop goes after this many of `stops`. Given, it lists every one, in order. Left
   * out, each stays after the delivery stop it followed.
   */
  pickups: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        pickupId: RowId,
        afterStops: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LIMITS.few })),
      }),
    ),
  ),
  /**
   * The BOLs on the trip, in order, when the change was made on screen. Given, a trip someone else
   * has changed since is refused, not put back as it was.
   */
  seen: Schema.optionalKey(Schema.Array(RowId)),
});
export type SetTripStopsPayload = typeof SetTripStopsPayload.Type;

/**
 * Put waiting BOLs after the stops a planned trip has, whatever else has gone on it since the
 * screen loaded. One already on it stays where it is, so a repeat changes nothing.
 */
export const AddTripStopsPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNos: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});
export type AddTripStopsPayload = typeof AddTripStopsPayload.Type;

/**
 * Move a shipped BOL that is not delivered to the end of another planned trip, or off its trip
 * (null). Nothing on the BOL or its invoice changes.
 */
export const MoveTripStopPayload = Schema.Struct({
  despatchNo: RowId,
  tripNo: Schema.NullOr(TripNo),
});
export type MoveTripStopPayload = typeof MoveTripStopPayload.Type;

/**
 * Add a collection stop to a planned delivery trip (no `pickupId`) or change one. Each PO line is
 * the supplier's, with something left to collect, on no trip that has left without collecting it
 * (one on another planned trip moves here). A quantity or pallets set by hand stay unless given;
 * null goes back to the estimate.
 */
export const SaveTripPickupPayload = Schema.Struct({
  tripNo: TripNo,
  pickupId: Schema.optionalKey(RowId),
  supplierCode: AccountCode,
  /** Null or left out: the supplier's own address. */
  supplierAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** A new stop: after this many delivery stops; default after the last. */
  afterStops: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LIMITS.few })),
  ),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  collections: Schema.Array(
    Schema.Struct({
      poLineId: RowId,
      quantity: Schema.optionalKey(
        Schema.NullOr(Schema.Number.check(within("quantity")).check(Schema.isGreaterThan(0))),
      ),
      pallets: Schema.optionalKey(Schema.NullOr(PalletCount)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type SaveTripPickupPayload = typeof SaveTripPickupPayload.Type;

export const PlanTripsPayload = Schema.Struct({
  date: IsoDate,
  /** Default: every active truck not out on a collection trip that day. */
  truckCodes: Schema.optionalKey(Schema.Array(TransportCode).check(Schema.isMinLength(1))),
  /** For this plan alone; default the settings'. */
  departAt: Schema.optionalKey(TimeOfDay),
  dayEndsAt: Schema.optionalKey(TimeOfDay),
  /**
   * Replace the day's planned trips with the plan (`TripPlanResult.replaced`). Trips already out or
   * done stay, and their trucks start again when they are back. Default false: only show the plan.
   */
  apply: Schema.optionalKey(Schema.Boolean),
  /**
   * With `apply`: the trips the plan on screen said it replaces. Given, the plan is refused when it
   * would now replace others, which staff have not seen.
   */
  replaces: Schema.optionalKey(Schema.Array(TripNo)),
});
export type PlanTripsPayload = typeof PlanTripsPayload.Type;

export const NotPlannedReason = Schema.Literals(["no_location", "too_big"]);
export type NotPlannedReason = typeof NotPlannedReason.Type;

export const NOT_PLANNED_LABELS: Record<NotPlannedReason, string> = {
  no_location: "Not on the map",
  too_big: "Too big for any truck",
};

/** With what the plan could not give it. */
export const PlannedStop = Schema.Struct({
  despatchNo: RowId,
  customerName: Schema.String,
  /** When that is not the customer's own name; the town ("" when not shown). */
  shipTo: Schema.String,
  city: Schema.String,
  customerPos: Schema.Array(Schema.String),
  /** "8:00–10:00"; null for any time. */
  wanted: Schema.NullOr(Schema.String),
  arriveAt: Schema.NullOr(Schema.String),
  /** After its window closes. */
  lateMinutes: Schema.Int,
  /** What its site needs that no truck running has. */
  unmet: Schema.Array(DeliveryRestriction),
  /** What its site needs that no truck is checked for, so the office arranges it. */
  toArrange: Schema.Array(DeliveryRestriction),
  /** It asks for a call first, and nobody has ticked that they rang. */
  callFirst: Schema.Boolean,
});
export type PlannedStop = typeof PlannedStop.Type;

export const TripPlanResult = Schema.Struct({
  /** The times the plan was made with. */
  departAt: TimeOfDay,
  dayEndsAt: TimeOfDay,
  trips: Schema.Array(
    Schema.Struct({
      truckCode: Schema.String,
      truckName: Schema.String,
      /**
       * The truck's usual driver, who the trip is given; null when they are busy (`driverBusy`).
       */
      driverName: Schema.NullOr(Schema.String),
      /**
       * The trip the usual driver is on then (null for one of this plan's own) with its truck: this
       * one has no driver yet.
       */
      driverBusy: Schema.NullOr(
        Schema.Struct({
          driverName: Schema.String,
          tripNo: Schema.NullOr(TripNo),
          truckName: Schema.String,
        }),
      ),
      departAt: TimeOfDay,
      /** The next day's with `backNextDay`. */
      backAt: Schema.String,
      backNextDay: Schema.Boolean,
      /** After `dayEndsAt`. */
      overMinutes: Schema.Int,
      totalKm: Schema.Number,
      spots: Schema.Int,
      weightLb: Schema.Number,
      weightEstimated: Schema.Boolean,
      despatchNos: Schema.Array(RowId),
      stops: Schema.Array(PlannedStop),
      /** The trip made from it when the plan was applied. */
      tripNo: Schema.NullOr(TripNo),
    }),
  ),
  notPlanned: Schema.Array(Schema.Struct({ despatchNo: RowId, reason: NotPlannedReason })),
  /**
   * Planned trips with order lines or a stop that is not a drop: the plan leaves them, and their
   * truck starts its next trip when it is back.
   */
  kept: Schema.Array(TripNo),
  /**
   * The planned trips the plan deletes, with what they have that is lost. Their BOLs are in
   * `trips`, or in `notPlanned` and come off. Empty when the plan has no trips.
   */
  replaced: Schema.Array(
    Schema.Struct({
      tripNo: TripNo,
      truckName: Schema.String,
      driverName: Schema.NullOr(Schema.String),
      departAt: Schema.NullOr(TimeOfDay),
      notes: Schema.String,
      despatchNos: Schema.Array(RowId),
    }),
  ),
  /**
   * Trucks out on a collection trip that day: left out of the plan unless named in `truckCodes`.
   */
  collecting: Schema.Array(
    Schema.Struct({ truckCode: Schema.String, truckName: Schema.String, tripNo: TripNo }),
  ),
});
export type TripPlanResult = typeof TripPlanResult.Type;

/**
 * An address with something to deliver to it on our truck and no place on the map, so its stops
 * have no times and can't be planned (docs/transport.md, "Locations").
 */
export const UnmappedPlace = Schema.Struct({
  customerCode: Schema.String,
  customerName: Schema.String,
  /** Null for the account's own address. */
  deliveryAddressId: Schema.NullOr(RowId),
  deliverTo: PrintedAddress,
  /** BOLs still to be delivered there, and open order lines that will go there. */
  bols: Schema.Int,
  orderLines: Schema.Int,
  /** The first of them: a BOL's ship date, or when a line is due. */
  nextOn: IsoDate,
});
export type UnmappedPlace = typeof UnmappedPlace.Type;

/** `listUnmappedPlaces` returns the soonest wanted first. */
export const UNMAPPED_PLACES_LIMIT = 300;

/**
 * Move what a truck that is out has not delivered to another planned trip, or a new one on
 * `truckCode`. Each BOL is recorded as not delivered on the first, with the reason.
 */
export const MoveRestOfTripPayload = Schema.Struct({
  tripNo: TripNo,
  to: Schema.Union([
    Schema.Struct({ tripNo: TripNo }),
    Schema.Struct({
      truckCode: TransportCode,
      driverCode: Schema.NullOr(TransportCode),
      departAt: Schema.NullOr(TimeOfDay),
    }),
  ]),
  /** "Truck broke down". */
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
});
export type MoveRestOfTripPayload = typeof MoveRestOfTripPayload.Type;

/** `outstanding`: planned or out. */
export const TripListStatus = Schema.Literals(["outstanding", "planned", "dispatched", "done"]);

export const ListTripsPayload = Schema.Struct({
  /** Inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Omitted: every status. */
  status: Schema.optionalKey(TripListStatus),
  truckCode: Schema.optionalKey(TransportCode),
  driverCode: Schema.optionalKey(TransportCode),
});
export type ListTripsPayload = typeof ListTripsPayload.Type;

/** `listTrips` returns the latest first. */
export const TRIP_LIST_LIMIT = 300;

export const PlanOrderLinesPayload = Schema.Struct({
  /** Null takes them off whatever trip they are on. */
  tripNo: Schema.NullOr(TripNo),
  salesOrderLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type PlanOrderLinesPayload = typeof PlanOrderLinesPayload.Type;

export const TripSheetPallet = Schema.Struct({
  palletId: RowId,
  locationCode: Schema.String,
  quantity: Schema.Number,
});

/**
 * What goes on the truck for one BOL line (the pallets it was despatched from) or planned order
 * line (the open pallets of its job, then free pallets of its part, oldest first).
 */
export const TripSheetItem = Schema.Struct({
  despatchNo: Schema.NullOr(RowId),
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  pallets: Schema.Array(TripSheetPallet),
});
export type TripSheetItem = typeof TripSheetItem.Type;

/** For its pick list and drop list. */
export const TripSheet = Schema.Struct({
  trip: Trip,
  items: Schema.Array(TripSheetItem),
});
export type TripSheet = typeof TripSheet.Type;

export class TripRpcs extends RpcGroup.make(
  Rpc.make("getTripBoard", {
    payload: { date: IsoDate },
    success: TripBoard,
  }),
  Rpc.make("getTrip", {
    payload: { tripNo: TripNo },
    success: Trip,
    error: NotFound,
  }),
  Rpc.make("createTrip", {
    payload: CreateTripPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("updateTrip", {
    payload: UpdateTripPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("setTripStops", {
    payload: SetTripStopsPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("addTripStops", {
    payload: AddTripStopsPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("moveTripStop", {
    payload: MoveTripStopPayload,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** planned → dispatched → done; dispatched back to planned to change it. */
  Rpc.make("setTripStatus", {
    payload: { tripNo: TripNo, status: TripStatus },
    success: Trip,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The call-ahead tick; false undoes it. */
  Rpc.make("setStopCalled", {
    payload: { tripNo: TripNo, despatchNo: RowId, called: Schema.Boolean },
    success: Trip,
    error: NotFound,
  }),
  /** Only a planned trip; its despatches wait for another. */
  Rpc.make("deleteTrip", {
    payload: { tripNo: TripNo },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Plan the day: the waiting despatches and those on planned trips, in the fewest trips by floor
   * spots and weight, morning stops first. A planned trip with order lines or a pick-up on it stays
   * as it is.
   */
  Rpc.make("planTrips", {
    payload: PlanTripsPayload,
    success: TripPlanResult,
    error: ValidationFailed,
  }),
  /** The soonest wanted first. */
  Rpc.make("listUnmappedPlaces", {
    success: Schema.Array(UnmappedPlace),
  }),
  /** Across days. */
  Rpc.make("listTrips", {
    payload: ListTripsPayload,
    success: Schema.Array(Trip),
  }),
  /** With no cap. */
  Rpc.make("pageTrips", {
    payload: { ...ListTripsPayload.fields, ...PageRequest },
    success: ListPage(Trip),
  }),
  /**
   * Plan open order lines onto a planned trip before they ship, or take them off (null). A line
   * moves from another planned trip; one on a trip that has left stays there.
   */
  Rpc.make("planOrderLines", {
    payload: PlanOrderLinesPayload,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("saveTripPickup", {
    payload: SaveTripPickupPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Only off a planned trip; its lines can go on another. */
  Rpc.make("removeTripPickup", {
    payload: { tripNo: TripNo, pickupId: RowId },
    success: Trip,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("getTripSheet", {
    payload: { tripNo: TripNo },
    success: TripSheet,
    error: NotFound,
  }),
).middleware(Authentication) {}

/**
 * A place a trip calls at, for Google Maps directions (docs/transport.md, "Google Maps"): its pin,
 * else its address as one line ("" for none).
 */
export const RouteStop = Schema.Struct({
  name: Schema.String,
  location: Schema.NullOr(GeoPoint),
  address: Schema.String,
});
export type RouteStop = typeof RouteStop.Type;

/** As one line, for Google Maps. */
export const addressText = (a: {
  readonly lines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country: string;
}): string =>
  [
    ...a.lines,
    [a.city, a.region, a.postcode].filter(Boolean).join(" "),
    a.country === "CA" ? "" : a.country,
  ]
    .map((line) => line.trim())
    .filter(Boolean)
    .join(", ");

const routeStop = (
  name: string,
  location: GeoPoint | null,
  address: PrintedAddress,
): RouteStop => ({
  name,
  location,
  address: addressText(address),
});

/**
 * In order: its BOLs with the other stops placed among them, then the planned order lines that have
 * not shipped, then the stops placed after its last drop. A trip planned on the delivery board has
 * no BOLs yet: its planned lines are its drops, so they must be on the route.
 */
export const tripRoute = (trip: Pick<Trip, "stops" | "lines" | "pickups">): Array<RouteStop> => {
  const pickupStop = (p: TripPickup) =>
    routeStop(
      p.kind === "collect" ? (p.supplierName ?? "") : p.description,
      p.location,
      p.collectFrom,
    );
  const after = (n: number) =>
    trip.pickups.filter((p) => Math.min(p.afterStops, trip.stops.length) === n).map(pickupStop);
  const out: Array<RouteStop> = [];
  trip.stops.forEach((stop, i) => {
    if (i === 0) out.push(...after(0));
    out.push(routeStop(stop.deliverTo.name || stop.customerName, stop.location, stop.deliverTo));
    if (i < trip.stops.length - 1) out.push(...after(i + 1));
  });
  for (const line of trip.lines)
    out.push(routeStop(line.deliverTo.name || line.customerName, line.location, line.deliverTo));
  out.push(...after(trip.stops.length));
  return out;
};

/** Its pin, else its address; null for neither. */
export const routeMapStop = (stop: RouteStop): MapStop | null =>
  stop.location ?? (stop.address.trim() || null);

/**
 * Google Maps directions through `stops` from the plant (and back to it with `back`), split as
 * `mapsRouteUrls` does. A stop with neither pin nor address is `skipped`, by name, so staff know.
 * Two calls in a row at one place are one stop. Without the plant on the map the route starts at
 * the first stop.
 */
export const routeLinks = (
  plant: GeoPoint | null,
  stops: ReadonlyArray<RouteStop>,
  back = true,
): { readonly urls: ReadonlyArray<string>; readonly skipped: ReadonlyArray<string> } => {
  const skipped: Array<string> = [];
  const places: Array<MapStop> = [];
  const keyOf = (p: MapStop) => (typeof p === "string" ? p.toLowerCase() : `${p.lat},${p.lng}`);
  for (const stop of stops) {
    const place = routeMapStop(stop);
    if (place === null) {
      skipped.push(stop.name || "A stop with no name");
      continue;
    }
    const last = places[places.length - 1];
    if (last === undefined || keyOf(last) !== keyOf(place)) places.push(place);
  }
  if (places.length === 0) return { urls: [], skipped };
  const route = plant ? [plant, ...places, ...(back ? [plant] : [])] : places;
  return { urls: mapsRouteUrls(route), skipped };
};
