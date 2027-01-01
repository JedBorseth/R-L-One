import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { TripCollection } from "./CollectionTrip.ts";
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
 * "Trips"). A stop is a despatch going on our own truck. OrderlineBOX's loads (PCKm028) and
 * the reference app's routes both do this; RL One numbers trips RT-101 on, as rl-erp does.
 */

export const TripNo = RowId;

/** "RT-101". */
export const tripLabel = (tripNo: number): string => `RT-${tripNo}`;

/**
 * planned: being built; its stops can change. dispatched: the truck has left (locked).
 * done: back at the plant.
 */
export const TripStatus = Schema.Literals(["planned", "dispatched", "done"]);
export type TripStatus = typeof TripStatus.Type;

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  planned: "Planned",
  dispatched: "Out",
  done: "Done",
};

/** A BOL line as the driver sees it: what it is and how many were shipped. */
export const StopLine = Schema.Struct({
  despatchLineId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
});
export type StopLine = typeof StopLine.Type;

/**
 * A despatch as a stop, on a trip or waiting for one. Staff without `contacts.view` get the
 * address with its name only, no location, and the notes without phone numbers or emails.
 */
export const TripStop = Schema.Struct({
  despatchNo: RowId,
  despatchDate: IsoDate,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The customer's purchase orders on the BOL, as the dock asks for them. */
  customerPos: Schema.Array(Schema.String),
  /** Where the goods go: the delivery address, or the account's own. */
  deliverTo: PrintedAddress,
  /**
   * The customer's delivery address they go to; null for the account's own. Missing on a day a
   * phone kept from an older version.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  location: Schema.NullOr(GeoPoint),
  deliveryWindow: DeliveryWindow,
  /**
   * The appointment set on the delivery board, and the board's tags, as the BOL was made. Missing
   * on a day a phone kept from an older version.
   */
  appointment: Schema.optionalKey(Schema.NullOr(DeliveryAppointment)),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
  callAhead: Schema.Boolean,
  callAheadNote: Schema.String,
  deliveryInstructions: Schema.String,
  /** The special instructions of the orders on the BOL. */
  orderInstructions: Schema.Array(OrderInstructions),
  /**
   * The BOL's note for the driver alone: on no BOL or invoice, so the customer never sees it.
   * Missing on a day a phone kept from an older version.
   */
  driverNote: Schema.optionalKey(Schema.String),
  /** Pallets on the despatch. */
  pallets: Schema.Int,
  /** Floor spots it takes: set by hand on the trip, or its pallet count. */
  spots: Schema.Int,
  /** The spots were set by hand. */
  spotsSet: Schema.Boolean,
  /**
   * Gross weight in lb: what the BOL records, else an estimate from its lines (docs/transport.md,
   * "Estimated weights"); null when there is neither.
   */
  weightLb: Schema.NullOr(Schema.Number),
  /** `weightLb` is the estimate: the BOL records none. */
  weightEstimated: Schema.Boolean,
  /** When the customer was called ahead; null until then. */
  calledAt: Schema.NullOr(Schema.Date),
  /** The driver's record of the delivery; null until it is delivered. */
  delivery: Schema.NullOr(StopDelivery),
  /**
   * It came back from an earlier trip and has not been delivered since: which trip, when and why.
   * On that trip itself it is null, and `delivery` says it was not delivered.
   */
  cameBack: Schema.NullOr(StopDelivery),
  /**
   * The trip it was taken off after it shipped, while it is on no other and not delivered; null
   * otherwise.
   */
  offTripNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  /**
   * On the trip it came back from: where the BOL has gone since, so it can't be delivered here
   * after all. The trip it is on now, or null for one that went out without a trip of ours, and
   * whether its delivery is recorded, with what became of it (`outcome`, null until it is). Null while it has gone nowhere else. Missing on a day a phone
   * kept from an older version.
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
  /** The ship-to's delivery restrictions (the delivery address's, else the account's). */
  restrictions: Schema.Array(DeliveryRestriction),
  /** A planned trip one of its order lines was planned onto; null when none was. */
  plannedTripNo: Schema.NullOr(Schema.Int),
  /**
   * What is on the BOL, to say at the door which line came up short. Missing on a day a phone
   * kept from an older version.
   */
  lines: Schema.optionalKey(Schema.Array(StopLine)),
  /**
   * The BOL is blind: whoever receives it may see the consignee, never the customer or us. Missing
   * on a day a phone kept from an older version.
   */
  blind: Schema.optionalKey(Schema.Boolean),
  /**
   * The BOL was cancelled: it came back undelivered and stays only as what happened on the trip.
   * Nothing prints for it. Missing on a day a phone kept from an older version.
   */
  cancelled: Schema.optionalKey(Schema.Boolean),
  /**
   * The supplier delivers all of it straight to the customer (a drop-ship), so it needs no truck of
   * ours. One put on a trip before that was known stays there until it is taken off.
   */
  supplierDelivers: Schema.optionalKey(Schema.Boolean),
});
export type TripStop = typeof TripStop.Type;

/**
 * An open order line planned onto a trip before it ships (OrderlineBOX's PCKm028s): the whole
 * of what it still owes. It leaves the trip when it is despatched in full, when the trip is
 * deleted, or when the trip is done.
 */
export const TripLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The line's customer PO, else the order's. */
  customerPo: Schema.String,
  deliverTo: PrintedAddress,
  partNo: Schema.String,
  description: Schema.String,
  /** When its next delivery is due. */
  dueOn: IsoDate,
  /** When it is to arrive and its tags, from the delivery board (`deliveryPlanOf`). */
  deliveryWindow: DeliveryWindow,
  appointment: Schema.NullOr(DeliveryAppointment),
  tags: Schema.Array(Schema.String),
  /** Still to ship. */
  quantity: Schema.Number,
  /** Pallets it should take: the quantity over the spec's pallet quantity, at least one. */
  pallets: Schema.Int,
  /** Estimated gross weight in lb, pallets included; null when the item's board has no weight. */
  weightLb: Schema.NullOr(Schema.Number),
  worksOrderNo: Schema.NullOr(RowId),
  /** The order's special instructions; "" when it has none. */
  specialInstructions: Schema.String,
  restrictions: Schema.Array(DeliveryRestriction),
  /** Where it goes on the map, as a stop's `location`; null when the address is not on it. */
  location: Schema.NullOr(GeoPoint),
});
export type TripLine = typeof TripLine.Type;

/**
 * The delivery restrictions a truck is checked against: a site that needs a tail lift, or a
 * short vehicle. The others (40 ft trailer, pallet truck, 24-hour booking) are for the office
 * to arrange, so they show on the stop but are not checked.
 */
export const CHECKED_RESTRICTIONS = ["tail_lift", "short_vehicle"] as const;

/** The restrictions in `restrictions` that `truck` does not meet. */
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
  /** Who it is for, for the warning. */
  customerName: Schema.String,
  restriction: DeliveryRestriction,
});
export type RestrictionProblem = typeof RestrictionProblem.Type;

/** A stop on a trip with its estimated times. */
export const TripStopOnTrip = Schema.Struct({
  ...TripStop.fields,
  seq: Schema.Int,
  /**
   * Estimated arrival, HH:MM; null without a location or the plant's. On a trip that is out it
   * follows the deliveries recorded so far.
   */
  arriveAt: Schema.NullOr(Schema.String),
  /** Estimated road km from the previous stop. */
  legKm: Schema.NullOr(Schema.Number),
  /** Minutes the estimate is after the delivery window closes; 0 once its outcome is recorded. */
  lateMinutes: Schema.Int,
});
export type TripStopOnTrip = typeof TripStopOnTrip.Type;

/**
 * What a stop that is not a drop does: `collect` a supplier's PO lines (a collection stop, or a
 * PO pickup on the delivery board), or a quick stop staff add by hand for something not in the
 * system: `pickup` (6 empty pallets) or `dropoff` (a sample).
 */
export const TripPickupKind = Schema.Literals(["collect", "pickup", "dropoff"]);
export type TripPickupKind = typeof TripPickupKind.Type;

export const TRIP_PICKUP_KIND_LABELS: Record<TripPickupKind, string> = {
  collect: "PO pickup",
  pickup: "Pick up",
  dropoff: "Drop off",
};

/**
 * A stop among the trip's drops that is not a delivery. A collection stop (docs/transport.md,
 * "Collection stops") calls at a supplier to pick up purchase order lines on the way, as a
 * collection trip would; its lines are collected and booked in the same way. A quick stop
 * ("Board stops") picks up or drops off something not in the system at an address, and the
 * driver ticks it done.
 */
export const TripPickup = Schema.Struct({
  pickupId: RowId,
  kind: TripPickupKind,
  /** Delivery stops before it: 0 is before the first drop, `stops.length` after the last. */
  afterStops: Schema.Int,
  /** The supplier a collection stop collects from; null for a quick stop. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** The supplier address it collects from; null for the supplier's own (or a quick stop). */
  supplierAddressId: Schema.NullOr(RowId),
  /** Where it is: the supplier's address, or a quick stop's address as typed (its lines). */
  collectFrom: PrintedAddress,
  /** Null when the address is not on the map: then its time is not estimated. */
  location: Schema.NullOr(GeoPoint),
  /** A quick stop's "6 empty pallets"; "" for a collection stop. */
  description: Schema.String,
  notes: Schema.String,
  /** What to collect there, in order; none at a quick stop. */
  collections: Schema.Array(TripCollection),
  /** Pallets it picks up (a quick drop-off: drops off). */
  pallets: Schema.Int,
  /** Estimated lb of what it collects; null when any of it is unknown, and at a quick stop. */
  weightLb: Schema.NullOr(Schema.Number),
  /** When a quick stop was ticked done; null until then (and for a collection stop). */
  doneAt: Schema.NullOr(Schema.Date),
  /** Estimated arrival, HH:MM; null without a location or the plant's. */
  arriveAt: Schema.NullOr(Schema.String),
  /** Estimated road km from the previous stop. */
  legKm: Schema.NullOr(Schema.Number),
});
export type TripPickup = typeof TripPickup.Type;

/**
 * Another trip of the day that has this one's driver on a different truck, or its truck, while
 * this one is on the road.
 */
export const TripClash = Schema.Struct({
  kind: Schema.Literals(["driver", "truck"]),
  /** The driver's or the truck's name. */
  name: Schema.String,
  /** The other trip: its number, truck, and when it leaves and is back. */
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
  /** How many high the truck stacks; it takes `floorSpots` × `stackHigh` pallets. */
  stackHigh: Schema.Int,
  maxWeightLb: Schema.Number,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  /** When it leaves the plant, HH:MM; null for the trip settings' first departure. */
  departAt: Schema.NullOr(TimeOfDay),
  notes: Schema.String,
  stops: Schema.Array(TripStopOnTrip),
  /** Order lines planned onto it that have not shipped yet. */
  lines: Schema.Array(TripLine),
  /** Collection stops among the drops, in order. */
  pickups: Schema.Array(TripPickup),
  /**
   * Pallet spaces taken where the truck is fullest: the stops and planned lines when it
   * leaves, less each drop and plus each pick-up along the way.
   */
  spotsUsed: Schema.Int,
  /** Weight in lb where the truck is heaviest, counted along the way as `spotsUsed` is. */
  weightLb: Schema.Number,
  /** Some of `weightLb` is estimated, not a weight recorded on a BOL. */
  weightEstimated: Schema.Boolean,
  /** Stops with no weight, recorded or estimated, so `weightLb` may be short. */
  stopsWithoutWeight: Schema.Int,
  /** Planned order lines and PO lines to collect with no estimate, which count as nothing too. */
  linesWithoutWeight: Schema.Int,
  /** Stops and planned lines whose site restrictions the truck does not meet. */
  restrictionProblems: Schema.Array(RestrictionProblem),
  /** Estimates from the trip settings; null until the plant and one of its stops are on the map. */
  estimate: Schema.NullOr(
    Schema.Struct({
      leavesAt: Schema.String,
      backAt: Schema.String,
      totalKm: Schema.Number,
      /** Stops still to be made that will miss their window. */
      lateStops: Schema.Int,
      /** `backAt` is after midnight. Missing on a day a phone kept from an older version. */
      backNextDay: Schema.optionalKey(Schema.Boolean),
      /** When trucks should be back (`TransportSettings.dayEndsAt`), and how far past it this is. */
      dayEndsAt: Schema.optionalKey(Schema.String),
      overMinutes: Schema.optionalKey(Schema.Int),
    }),
  ),
  /**
   * Trips of the day that want the same driver or truck at the same time. Missing on a day a phone
   * kept from an older version.
   */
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

/** The warning for a trip back after trucks should be; null for one in time. */
export const dayEndText = (back: {
  readonly backAt: string;
  readonly backNextDay?: boolean | undefined;
  readonly dayEndsAt?: string | undefined;
  readonly overMinutes?: number | undefined;
}): string | null =>
  !back.overMinutes || back.dayEndsAt === undefined
    ? null
    : `Back at ${back.backAt}${back.backNextDay ? " the next day" : ""}, ${minutesText(back.overMinutes)} after trucks should be back (${back.dayEndsAt}).`;

/** The warning for a clash of trip `tripNo` on `truckName`, naming both trips. */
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

/** What is wrong with when a trip runs: its driver or truck is on another, or it is back too late. */
export const tripWarnings = (trip: Trip): ReadonlyArray<string> => {
  const late = trip.estimate && trip.status !== "done" ? dayEndText(trip.estimate) : null;
  return [
    ...(trip.clashes ?? []).map((clash) => tripClashText(trip, clash)),
    ...(late === null ? [] : [late]),
  ];
};

/**
 * What a day before today left behind (docs/transport.md, "Left from earlier days"): BOLs shipped
 * that day on our own truck that never went on a trip, and its trips not finished.
 */
export const LeftFromDay = Schema.Struct({
  date: IsoDate,
  loads: Schema.Int,
  tripsOut: Schema.Int,
  /** Planned for that day with something on them, and never left. */
  tripsNotStarted: Schema.Int,
});
export type LeftFromDay = typeof LeftFromDay.Type;

/** How many days back a BOL on no trip is looked for: an older one is taken as delivered. */
export const LEFT_LOADS_DAYS = 14;

/** One day: its trips and the own-truck despatches of that date on none. */
export const TripBoard = Schema.Struct({
  date: IsoDate,
  trips: Schema.Array(Trip),
  /**
   * With them, until they go again: any that came back undelivered on or before the day, and any
   * taken off a trip after it shipped (`offTripNo`), whatever its ship date.
   */
  waiting: Schema.Array(TripStop),
  /** What earlier days left behind, latest first. Only on today's board. */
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
  /** Despatches to put on it, in order. */
  despatchNos: Schema.optionalKey(Schema.Array(RowId)),
});
export type CreateTripPayload = typeof CreateTripPayload.Type;

/** Fields left out stay as they are. Only a planned trip changes. */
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
  /** Floor spots, when not the pallet count. Null or left out uses the pallet count. */
  spots: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))),
  ),
});

/**
 * The trip's stops in driving order, replacing those it had. Each must be a confirmed
 * despatch going on our own truck and on no other trip.
 */
export const SetTripStopsPayload = Schema.Struct({
  tripNo: TripNo,
  stops: Schema.Array(TripStopInput),
  /**
   * Where each collection stop goes: after this many of `stops` (0 first). Given, it lists
   * every collection stop of the trip, in order. Left out, each stays after the delivery stop
   * it followed.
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
   * The BOLs that were on the trip, in order, when the change was made on screen. Given, a trip
   * someone else has changed since is refused, not put back as it was.
   */
  seen: Schema.optionalKey(Schema.Array(RowId)),
});
export type SetTripStopsPayload = typeof SetTripStopsPayload.Type;

/**
 * Put waiting BOLs on a planned trip, after the stops it has, whatever else has gone on it since
 * the screen loaded. One already on the trip stays where it is, so a repeat changes nothing.
 */
export const AddTripStopsPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNos: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});
export type AddTripStopsPayload = typeof AddTripStopsPayload.Type;

/**
 * Move a shipped BOL that is not delivered to another planned trip, at the end of its stops, or
 * off its trip (null). Nothing on the BOL or its invoice changes.
 */
export const MoveTripStopPayload = Schema.Struct({
  despatchNo: RowId,
  tripNo: Schema.NullOr(TripNo),
});
export type MoveTripStopPayload = typeof MoveTripStopPayload.Type;

const PickupPallets = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }));

/**
 * Add a collection stop to a planned delivery trip (no `pickupId`) or change one: the supplier,
 * the address to collect from, and the PO lines to collect there, each the supplier's with
 * something left to collect and on no trip that has left without collecting it (one on another
 * planned trip moves here). A quantity or pallets set by hand stay unless given; null goes back
 * to the estimate.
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
      pallets: Schema.optionalKey(Schema.NullOr(PickupPallets)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type SaveTripPickupPayload = typeof SaveTripPickupPayload.Type;

export const PlanTripsPayload = Schema.Struct({
  date: IsoDate,
  /**
   * The trucks to plan with; default every active truck not out on a collection trip that
   * day.
   */
  truckCodes: Schema.optionalKey(Schema.Array(TransportCode).check(Schema.isMinLength(1))),
  /** For this plan alone: when the first trucks leave and should be back; default the settings'. */
  departAt: Schema.optionalKey(TimeOfDay),
  dayEndsAt: Schema.optionalKey(TimeOfDay),
  /**
   * Replace the day's planned trips with the plan (`TripPlanResult.replaced`; those in `kept`
   * stay). Trips already out or done stay, and their trucks start again when they are back.
   * Default false: only show the plan.
   */
  apply: Schema.optionalKey(Schema.Boolean),
  /**
   * With `apply`: the trips the plan on screen said it replaces. Given, the plan is refused when
   * it would now replace others, as staff have not seen what they would lose.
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

/** A stop of a planned trip, with what the plan could not give it. */
export const PlannedStop = Schema.Struct({
  despatchNo: RowId,
  customerName: Schema.String,
  /** Where it goes, when that is not the customer's own name; the town ("" when not shown). */
  shipTo: Schema.String,
  city: Schema.String,
  customerPos: Schema.Array(Schema.String),
  /** When it is wanted ("8:00–10:00"); null for any time. */
  wanted: Schema.NullOr(Schema.String),
  arriveAt: Schema.NullOr(Schema.String),
  /** Minutes after its window closes that the truck gets there. */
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
      /** The truck's usual driver, who the trip is given; null when they are busy (`driverBusy`). */
      driverName: Schema.NullOr(Schema.String),
      /**
       * The usual driver is on another trip then, so this one has none yet: who, and the trip they
       * are on (null for one of this plan's own) with its truck.
       */
      driverBusy: Schema.NullOr(
        Schema.Struct({
          driverName: Schema.String,
          tripNo: Schema.NullOr(TripNo),
          truckName: Schema.String,
        }),
      ),
      departAt: TimeOfDay,
      /** The clock when it is back: the next day's with `backNextDay`. */
      backAt: Schema.String,
      backNextDay: Schema.Boolean,
      /** Minutes after `dayEndsAt` that it is back. */
      overMinutes: Schema.Int,
      totalKm: Schema.Number,
      spots: Schema.Int,
      weightLb: Schema.Number,
      /** Some of `weightLb` is estimated. */
      weightEstimated: Schema.Boolean,
      despatchNos: Schema.Array(RowId),
      stops: Schema.Array(PlannedStop),
      /** The trip made from it when the plan was applied. */
      tripNo: Schema.NullOr(TripNo),
    }),
  ),
  notPlanned: Schema.Array(Schema.Struct({ despatchNo: RowId, reason: NotPlannedReason })),
  /**
   * Planned trips with order lines planned on them or a stop that is not a drop: the plan leaves
   * them as they are, and their truck starts its next trip when it is back.
   */
  kept: Schema.Array(TripNo),
  /**
   * The planned trips the plan replaces: they are deleted, with the driver, leaving time and
   * notes they have. Their BOLs are in `trips`, or in `notPlanned` and come off. Empty when the
   * plan has no trips.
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
   * Trucks out on a collection trip that day (PCKm031) not yet back: left out of the plan
   * unless named in `truckCodes`.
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
  /** The customer's delivery address; null for the account's own. */
  deliveryAddressId: Schema.NullOr(RowId),
  deliverTo: PrintedAddress,
  /** BOLs still to be delivered there, and open order lines that will go there. */
  bols: Schema.Int,
  orderLines: Schema.Int,
  /** The first of them: a BOL's ship date, or when a line is due. */
  nextOn: IsoDate,
});
export type UnmappedPlace = typeof UnmappedPlace.Type;

/** At most this many come back from `listUnmappedPlaces`, the soonest wanted first. */
export const UNMAPPED_PLACES_LIMIT = 300;

/**
 * Move what a truck that is out has not delivered to another trip: one planned already, or a new
 * one on `truckCode`. Each BOL is recorded as not delivered on the first, with the reason.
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
  /** Why: "Truck broke down". */
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
});
export type MoveRestOfTripPayload = typeof MoveRestOfTripPayload.Type;

/** OrderlineBOX's trips summary filter: outstanding is planned or out. */
export const TripListStatus = Schema.Literals(["outstanding", "planned", "dispatched", "done"]);
export type TripListStatus = typeof TripListStatus.Type;

export const ListTripsPayload = Schema.Struct({
  /** Trip dates, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Omitted: every status. */
  status: Schema.optionalKey(TripListStatus),
  truckCode: Schema.optionalKey(TransportCode),
  driverCode: Schema.optionalKey(TransportCode),
});
export type ListTripsPayload = typeof ListTripsPayload.Type;

/** At most this many trips come back from `listTrips`, the latest first. */
export const TRIP_LIST_LIMIT = 300;

export const PlanOrderLinesPayload = Schema.Struct({
  /** The planned trip to put them on; null takes them off whatever trip they are on. */
  tripNo: Schema.NullOr(TripNo),
  salesOrderLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type PlanOrderLinesPayload = typeof PlanOrderLinesPayload.Type;

/** A pallet to pick for a trip, and where it is. */
export const TripSheetPallet = Schema.Struct({
  palletId: RowId,
  locationCode: Schema.String,
  quantity: Schema.Number,
});

/**
 * What goes on the truck for one BOL line or planned order line: for a BOL the pallets it
 * was despatched from, for a planned line the open pallets of its job, then free pallets of
 * its part, oldest first.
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

/** A trip with what is on it, for its pick list and drop list. */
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
  /** The call-ahead tick: the customer was rung (or not, to undo). */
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
   * Plan the day: the waiting despatches and those on planned trips, packed into the fewest
   * trips by floor spots and weight, morning stops first, each trip in driving order. A planned
   * trip with order lines or a pick-up on it stays as it is.
   */
  Rpc.make("planTrips", {
    payload: PlanTripsPayload,
    success: TripPlanResult,
    error: ValidationFailed,
  }),
  /** Addresses with deliveries of ours to come that are not on the map, the soonest wanted first. */
  Rpc.make("listUnmappedPlaces", {
    success: Schema.Array(UnmappedPlace),
  }),
  /** Trips across days (OrderlineBOX's trips summary), by status, truck and driver. */
  Rpc.make("listTrips", {
    payload: ListTripsPayload,
    success: Schema.Array(Trip),
  }),
  /** `listTrips` a page at a time, with no cap. */
  Rpc.make("pageTrips", {
    payload: { ...ListTripsPayload.fields, ...PageRequest },
    success: ListPage(Trip),
  }),
  /**
   * Plan open order lines onto a planned trip before they ship, or take them off (null). A
   * line moves from another planned trip; one on a trip that has left stays there.
   */
  Rpc.make("planOrderLines", {
    payload: PlanOrderLinesPayload,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Add or change a collection stop on a planned delivery trip. */
  Rpc.make("saveTripPickup", {
    payload: SaveTripPickupPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Take a collection stop off a planned trip; its lines can go on another. */
  Rpc.make("removeTripPickup", {
    payload: { tripNo: TripNo, pickupId: RowId },
    success: Trip,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The trip with its goods and pallets, for the pick list and drop list. */
  Rpc.make("getTripSheet", {
    payload: { tripNo: TripNo },
    success: TripSheet,
    error: NotFound,
  }),
).middleware(Authentication) {}

/**
 * A place a trip calls at, for its Google Maps directions (docs/transport.md, "Google Maps"):
 * who or what it is, and its pin, else its address as one line ("" when it has none).
 */
export const RouteStop = Schema.Struct({
  name: Schema.String,
  location: Schema.NullOr(GeoPoint),
  address: Schema.String,
});
export type RouteStop = typeof RouteStop.Type;

/** An address as one line for Google Maps: its lines, town, province, post code, country. */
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
 * The places a trip calls at, in order: its BOLs (despatched stops) with the stops that are not
 * deliveries placed among them, then the order lines planned onto it that have not shipped yet
 * in the trip's order (what the delivery board shows on it), then the stops placed after its
 * last drop. A trip planned on the delivery board has no BOLs yet: its planned lines are its
 * drops, so they must be on the route (Trello card 82: the link showed only the plant).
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

/** Where Google Maps goes for a stop: its pin, else its address; null for neither. */
export const routeMapStop = (stop: RouteStop): MapStop | null =>
  stop.location ?? (stop.address.trim() || null);

/**
 * Google Maps directions through `stops` from the plant (and back to it with `back`), leg by
 * leg as `mapsRouteUrls` splits them. A stop with neither pin nor address can't be on the map:
 * it is `skipped`, by name, so staff know. Two calls in a row at one place are one stop.
 * Without the plant on the map the route starts at the first stop.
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
