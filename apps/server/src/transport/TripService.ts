import {
  type AddTripStopsPayload,
  BoardMarks,
  BUSINESS_TIME_ZONE,
  businessDate,
  type CreateTripPayload,
  type CurrentUser,
  DeliveryWindow,
  dayEndMinute,
  deliveryPlanOf,
  deliveryTimeRange,
  deliveryTimeText,
  type GeoPoint,
  InvalidState,
  IsoDate,
  type ListTripsPayload,
  type MoveTripStopPayload,
  minutesOfDay,
  NotFound,
  type PlannedStop,
  type PlanOrderLinesPayload,
  type PlanStop,
  type PlanTripsPayload,
  planTrips,
  type RestrictionProblem,
  type SetTripStopsPayload,
  StopDelivery,
  TRIP_LIST_LIMIT,
  type TransportSettings,
  type Trip,
  type TripBoard,
  TripLine,
  type TripPickup,
  type TripPlanResult,
  type TripSheet,
  TripSheetItem,
  TripStatus,
  TripStop,
  type TripStopOnTrip,
  timeOfDay,
  tripLabel,
  tripTimeline,
  truckPallets,
  UNMAPPED_PLACES_LIMIT,
  UnmappedPlace,
  type UpdateTripPayload,
  unmetRestrictions,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { pieceMeasures } from "../production/pieceMeasures.ts";
import { nextDueOn } from "../sales/deliveries.ts";
import { actorId } from "../shared/Actor.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { DROP_SHIP_PO } from "../shared/freeStock.ts";
import { jsonRows } from "../shared/JsonRows.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { orderInstructionsSql, ordersOnBol } from "../shared/orderInstructions.ts";
import { ON_OUR_TRUCK } from "../shared/ourTruck.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { OWED_BOARD_MARKS } from "./boardMarks.ts";
import { CollectionTripService, type TripPickupRow } from "./CollectionTripService.ts";
import { leftBefore, tripsToDrive } from "./earlierDays.ts";
import {
  estimatedPallets,
  estimatedWeight,
  SHIP_TO_ADDRESS,
  SHIP_TO_LOCATION,
  SHIP_TO_RESTRICTIONS,
  STOP_LOCATION,
  STOP_SHIP_TO,
} from "./planningSql.ts";
import {
  CAME_BACK_JSON,
  cameBackSql,
  DELIVERY_COLUMNS,
  DeliveryFields,
  deliveryOf,
  offTripSql,
  STOP_DELIVERY_JOIN,
  STOP_DONE,
  signedAtSql,
  WENT_AGAIN,
} from "./stopDeliveries.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { arrange, notingTripOrder, readOrder, writeOrder } from "./tripOrder.ts";
import {
  backTimes,
  clashesOf,
  minuteOnTrip,
  type TimedTrip,
  timedTrip,
  tripSpan,
} from "./tripTimes.ts";

const TripRow = Schema.Struct({
  tripNo: Schema.Int,
  tripDate: IsoDate,
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  floorSpots: Schema.Int,
  stackHigh: Schema.Int,
  tailLift: Schema.Boolean,
  shortVehicle: Schema.Boolean,
  maxWeightLb: Schema.Number,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  departAt: Schema.NullOr(Schema.String),
  notes: Schema.String,
  dispatchedAt: Schema.NullOr(Schema.Date),
  doneAt: Schema.NullOr(Schema.Date),
});
type TripRow = typeof TripRow.Type;
const decodeTrips = Schema.decodeUnknownEffect(Schema.Array(TripRow));

const { delivery: _delivery, cameBack: _cameBack, ...stopFields } = TripStop.fields;
const StopRow = Schema.Struct({
  ...stopFields,
  ...DeliveryFields,
  cameBack: Schema.NullOr(Schema.toCodecJson(StopDelivery)),
  tripNo: Schema.NullOr(Schema.Int),
  seq: Schema.NullOr(Schema.Int),
  status: Schema.String,
  deliveryMethod: Schema.String,
  supplierDelivers: Schema.Boolean,
});
type StopRow = typeof StopRow.Type;
const decodeStops = Schema.decodeUnknownEffect(Schema.Array(StopRow));

const decodePlaces = Schema.decodeUnknownEffect(Schema.Array(UnmappedPlace));

const {
  deliveryWindow: _window,
  appointment: _appointment,
  tags: _tags,
  ...lineFields
} = TripLine.fields;
const LineRow = Schema.Struct({
  ...lineFields,
  usualWindow: DeliveryWindow,
  marks: Schema.Array(BoardMarks),
  tripNo: Schema.Int,
});
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));
const decodeSheetItems = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ ...TripSheetItem.fields, tripNo: Schema.NullOr(Schema.Int), seq: Schema.Int }),
  ),
);

const TRIP_SELECT = `
  SELECT r.trip_no AS "tripNo", r.trip_date::text AS "tripDate", r.status,
         r.truck_code AS "truckCode", t.name AS "truckName", t.floor_spots AS "floorSpots",
         t.stack_high AS "stackHigh", t.tail_lift AS "tailLift",
         t.short_vehicle AS "shortVehicle", t.max_weight_lb::float8 AS "maxWeightLb", r.driver_code AS "driverCode",
         dr.name AS "driverName", r.depart_at AS "departAt", r.notes,
         r.dispatched_at AS "dispatchedAt", r.done_at AS "doneAt"
  FROM trips r
  JOIN trucks t ON t.code = r.truck_code
  LEFT JOIN drivers dr ON dr.code = r.driver_code`;

/** The trip BOL `d` was taken off after it shipped, until it is delivered some other way. */
const OFF_TRIP = `
  (CASE WHEN ${offTripSql("d")} THEN d.off_trip_no END)`;

/** What is on BOL `d`, for the driver to say which line came up short (`TripStop.lines`). */
const STOP_LINES = `
  SELECT bl.id AS "despatchLineId", bp.part_no AS "partNo",
         coalesce(nullif(bs.description, ''), bp.description) AS description,
         bl.quantity::float8 AS quantity
  FROM despatch_lines bl
  JOIN sales_order_lines bs ON bs.id = bl.sales_order_line_id
  JOIN parts bp ON bp.id = bl.part_id
  WHERE bl.despatch_no = d.despatch_no`;

/**
 * What BOL `d` should weigh, from its lines and its pallets (`p`, else the count recorded). The
 * empty pallets count when its items all go on one pallet type.
 */
const BOL_WEIGHT = `
  (SELECT CASE WHEN bool_and(pm.weight_lb IS NOT NULL)
               THEN greatest(round(
                 sum(dl.quantity * pm.weight_lb)
                 + CASE WHEN count(DISTINCT coalesce(pm.pallet_type_code, '')) = 1
                        THEN coalesce(d.pallet_count, p.pallets, 0) * max(pm.pallet_lb)
                        ELSE 0 END), 1) END
   FROM despatch_lines dl
   LEFT JOIN LATERAL (${pieceMeasures("dl.part_id")}) pm ON true
   WHERE dl.despatch_no = d.despatch_no)::float8`;

/**
 * A despatch as a stop. The goods go to the delivery address when it has one, else the
 * account's own; a delivery address with no name or phone takes the account's. A delivery
 * address not on the map has no location: the account's would send the truck to the wrong
 * place. Its pallets are the count recorded on the BOL (Create BOL's Pallets, or its pallet
 * breakdown or lines' pallets), else the stock pallets it was taken from. Each pallet takes a
 * floor spot unless the trip says otherwise. A BOL with no gross weight recorded is weighed from
 * its lines, unless one of them has no weight (docs/transport.md, "Estimated weights").
 *
 * `stops` says which of its trip stops (`ts`) to join: `every` trip it went on, for reading a
 * trip; `open`, the one it is on now, leaving out those it came back from undelivered.
 */
const stopSelect = (stops: "every" | "open") => `
  SELECT d.despatch_no AS "despatchNo", d.despatch_date::text AS "despatchDate",
         d.customer_code AS "customerCode", c.name AS "customerName",
         (SELECT coalesce(json_agg(po ORDER BY po), '[]'::json) FROM (
            SELECT DISTINCT coalesce(nullif(sol.customer_po, ''), so.customer_po) AS po
            FROM despatch_lines dl
            JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
            JOIN sales_orders so ON so.order_no = sol.order_no
            WHERE dl.despatch_no = d.despatch_no
          ) pos WHERE po <> '') AS "customerPos",
         ${STOP_SHIP_TO} AS "deliverTo", d.delivery_address_id AS "deliveryAddressId",
         ${STOP_LOCATION} AS location,
         d.delivery_window AS "deliveryWindow", d.appointment, d.board_tags AS tags,
         ${OFF_TRIP} AS "offTripNo", d.call_ahead AS "callAhead",
         d.call_ahead_note AS "callAheadNote", c.delivery_instructions AS "deliveryInstructions",
         ${orderInstructionsSql(ordersOnBol("d.despatch_no"))} AS "orderInstructions",
         d.driver_note AS "driverNote",
         coalesce(d.pallet_count, p.pallets, 0)::int AS pallets,
         coalesce(ts.spots, greatest(coalesce(d.pallet_count, p.pallets, 0), 1))::int AS spots,
         ts.spots IS NOT NULL AS "spotsSet",
         coalesce(d.gross_weight::float8, ${BOL_WEIGHT}) AS "weightLb",
         d.gross_weight IS NULL AS "weightEstimated", ts.called_at AS "calledAt",
         ts.trip_no AS "tripNo", ts.seq, d.status, d.delivery_method AS "deliveryMethod",
         supplier_delivers(d.despatch_no) AS "supplierDelivers",
         ${SHIP_TO_RESTRICTIONS} AS restrictions,
         (SELECT min(tol.trip_no) FROM despatch_lines pdl
          JOIN trip_order_lines tol ON tol.sales_order_line_id = pdl.sales_order_line_id
            AND tol.trip_no IS DISTINCT FROM d.off_trip_no
          JOIN trips ptr ON ptr.trip_no = tol.trip_no AND ptr.status = 'planned'
          WHERE pdl.despatch_no = d.despatch_no) AS "plannedTripNo",
         ${CAME_BACK_JSON} AS "cameBack",
         ${WENT_AGAIN} AS "wentAgain", d.blind,
         ${jsonRows(STOP_LINES, 'x."despatchLineId"')} AS lines,
         ${DELIVERY_COLUMNS}
  FROM despatch_notes d
  JOIN customers c ON c.code = d.customer_code
  LEFT JOIN delivery_addresses da ON da.id = d.delivery_address_id
  LEFT JOIN trip_stops ts ON ts.despatch_no = d.despatch_no
    ${stops === "open" ? "AND ts.not_delivered_id IS NULL" : ""}
  ${STOP_DELIVERY_JOIN}
  LEFT JOIN LATERAL ${cameBackSql("d.despatch_no")} cb ON ts.not_delivered_id IS NULL
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT dp.pallet_id) AS pallets
    FROM despatch_lines dl JOIN despatch_pallets dp ON dp.despatch_line_id = dl.id
    WHERE dl.despatch_no = d.despatch_no
  ) p ON true`;

const toStop = (row: StopRow): TripStop => ({
  despatchNo: row.despatchNo,
  despatchDate: row.despatchDate,
  customerCode: row.customerCode,
  customerName: row.customerName,
  customerPos: row.customerPos,
  deliverTo: row.deliverTo,
  deliveryAddressId: row.deliveryAddressId ?? null,
  location: row.location,
  deliveryWindow: row.deliveryWindow,
  appointment: row.appointment ?? null,
  tags: row.tags ?? [],
  offTripNo: row.offTripNo ?? null,
  callAhead: row.callAhead,
  callAheadNote: row.callAheadNote,
  deliveryInstructions: row.deliveryInstructions,
  orderInstructions: row.orderInstructions,
  driverNote: row.driverNote ?? "",
  pallets: row.pallets,
  spots: row.spots,
  spotsSet: row.spotsSet,
  weightLb: row.weightLb,
  weightEstimated: row.weightEstimated && row.weightLb !== null,
  calledAt: row.calledAt,
  delivery: deliveryOf(row),
  cameBack: row.cameBack,
  wentAgain: row.wentAgain ?? null,
  blind: row.blind ?? false,
  cancelled: row.status === "cancelled",
  supplierDelivers: row.supplierDelivers ?? false,
  restrictions: row.restrictions,
  plannedTripNo: row.plannedTripNo,
  ...(row.lines === undefined ? {} : { lines: row.lines }),
});

/** What order line `sol` still owes. */
const LINE_TO_SHIP = "sol.quantity - sol.despatched_qty";

/**
 * Open order lines planned onto trips that still have something to ship, with their trip
 * (`tol`). Lines despatched in full drop off by themselves.
 */
const LINE_SELECT = `
  SELECT tol.trip_no AS "tripNo", sol.id AS "salesOrderLineId", sol.order_no AS "orderNo",
         sol.line_no AS "lineNo", so.customer_code AS "customerCode",
         c.name AS "customerName",
         coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
         ${SHIP_TO_ADDRESS} AS "deliverTo",
         p.part_no AS "partNo", coalesce(nullif(sol.description, ''), p.description) AS description,
         (${nextDueOn("sol")})::text AS "dueOn",
         c.delivery_window AS "usualWindow", ${OWED_BOARD_MARKS("sol")} AS marks,
         (${LINE_TO_SHIP})::float8 AS quantity,
         ${estimatedPallets(LINE_TO_SHIP)} AS pallets,
         ${estimatedWeight(LINE_TO_SHIP, `${estimatedPallets(LINE_TO_SHIP)} * pm.pallet_lb`)}
           AS "weightLb",
         w.wo_no AS "worksOrderNo", so.special_instructions AS "specialInstructions",
         ${SHIP_TO_RESTRICTIONS} AS restrictions,
         ${SHIP_TO_LOCATION} AS location
  FROM trip_order_lines tol
  JOIN sales_order_lines sol ON sol.id = tol.sales_order_line_id
  JOIN sales_orders so ON so.order_no = sol.order_no
  JOIN customers c ON c.code = so.customer_code
  JOIN parts p ON p.id = sol.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN LATERAL (${pieceMeasures("sol.part_id")}) pm ON true
  LEFT JOIN delivery_addresses da ON da.id = ${LINE_SHIP_TO()}
  LEFT JOIN works_orders w ON w.sales_order_line_id = sol.id
  WHERE sol.status = 'open' AND sol.quantity > sol.despatched_qty`;

const toLine = ({
  tripNo: _tripNo,
  usualWindow,
  marks,
  ...line
}: typeof LineRow.Type): TripLine => {
  const { deliveryWindow, appointment, tags } = deliveryPlanOf(usualWindow, marks);
  return { ...line, deliveryWindow, appointment, tags };
};

/** The stops and planned lines whose site restrictions the truck doesn't meet. */
const restrictionProblems = (
  truck: { tailLift: boolean; shortVehicle: boolean },
  stops: ReadonlyArray<TripStop>,
  lines: ReadonlyArray<TripLine>,
): Array<RestrictionProblem> => [
  ...stops.flatMap((s) =>
    unmetRestrictions(truck, s.restrictions).map((restriction) => ({
      despatchNo: s.despatchNo,
      salesOrderLineId: null,
      customerName: s.customerName,
      restriction,
    })),
  ),
  ...lines.flatMap((l) =>
    unmetRestrictions(truck, l.restrictions).map((restriction) => ({
      despatchNo: null,
      salesOrderLineId: l.salesOrderLineId,
      customerName: l.customerName,
      restriction,
    })),
  ),
];

const planStop = (s: TripStop): PlanStop => ({
  id: s.despatchNo,
  location: s.location,
  spots: s.spots,
  weightLb: s.weightLb ?? 0,
  window: deliveryTimeRange(s),
  needsTailLift: s.restrictions.includes("tail_lift"),
  needsShortVehicle: s.restrictions.includes("short_vehicle"),
});

const timingOf = (settings: TransportSettings) =>
  settings.plantLocation
    ? {
        plant: settings.plantLocation,
        averageKmh: settings.averageKmh,
        roadFactor: settings.roadFactor,
        stopMinutes: settings.stopMinutes,
        reloadMinutes: settings.reloadMinutes,
      }
    : null;

/** A delivery stop with its place in the trip's order (`trip_stops.seq`). */
type OrderedStop = { readonly stop: TripStop; readonly seq: number };

/** Pallets a stop that is not a drop picks up (or a quick drop-off drops off). */
const pickupPallets = (p: TripPickupRow) =>
  p.kind === "collect" ? p.collections.reduce((n, c) => n + c.pallets, 0) : (p.quickPallets ?? 0);

/** What a collection stop picks up, estimated; null when any of it is unknown. */
const pickupWeight = (p: TripPickupRow) =>
  p.collections.length === 0
    ? null
    : p.collections.reduce<number | null>(
        (n, c) => (n === null || c.weightLb === null ? null : n + c.weightLb),
        0,
      );

const round1 = (n: number) => Math.round(n * 10) / 10;

const samePlace = (a: GeoPoint | null | undefined, b: GeoPoint | null | undefined) =>
  !!a && !!b && a.lat === b.lat && a.lng === b.lng;

/**
 * The drops a trip's planned order lines make, as `tripRoute` puts them on the map: after its
 * last BOL, before the stops placed after it, and one drop for lines in a row to one place (the
 * last BOL's, too). They have no BOL yet, so no window and no arrival of their own to show. A
 * truck that has left went without them.
 */
const plannedDrops = (
  row: TripRow,
  lines: ReadonlyArray<TripLine>,
  lastStop: GeoPoint | null,
): ReadonlyArray<PlanStop> => {
  if (row.status !== "planned") return [];
  let before = lastStop;
  return lines.flatMap(({ location }) => {
    if (!location || samePlace(location, before)) return [];
    before = location;
    return [{ id: 0, location, spots: 0, weightLb: 0, window: null }];
  });
};

/** When the truck was done at each stop recorded so far, by the id it has on the clock. */
const recordedTimes = (
  row: TripRow,
  items: ReadonlyArray<{ stop: TripStop | null; pickup: TripPickupRow | null }>,
) =>
  new Map(
    items.flatMap((it): Array<[number, number]> => {
      const at = it.stop ? it.stop.delivery?.capturedAt : it.pickup?.doneAt;
      const minute = at ? minuteOnTrip(row.tripDate, at) : null;
      return minute === null ? [] : [[it.stop?.despatchNo ?? -it.pickup!.pickupId, minute]];
    }),
  );

/**
 * The trip with its stops in order, its load and, with the plant on the map, its clock.
 * Collection stops take their place among the drops: on the clock when their supplier is on
 * the map (else they add no time), and on the load from where they pick up.
 */
const buildTrip = (
  row: TripRow,
  ordered: ReadonlyArray<OrderedStop>,
  lines: ReadonlyArray<TripLine>,
  pickupRows: ReadonlyArray<TripPickupRow>,
  settings: TransportSettings,
): Trip => {
  const stops = ordered.map((o) => o.stop);
  const items = [
    ...ordered.map((o) => ({ seq: o.seq, stop: o.stop, pickup: null })),
    ...pickupRows.map((p) => ({ seq: p.seq, stop: null, pickup: p })),
  ].sort((a, b) => a.seq - b.seq || (a.stop ? -1 : 1));
  const timing = timingOf(settings);
  const startMin = minutesOfDay(row.departAt ?? settings.departAt);
  const drops = plannedDrops(row, lines, stops.at(-1)?.location ?? null);
  const calls = items.map((it) =>
    it.stop
      ? planStop(it.stop)
      : {
          id: -it.pickup!.pickupId,
          location: it.pickup!.location,
          spots: 0,
          weightLb: 0,
          window: null,
        },
  );
  calls.splice(items.findLastIndex((it) => it.stop) + 1, 0, ...drops);
  const planned = timing ? tripTimeline(calls, startMin, timing) : null;
  // Once it has left, its times follow what happened: when it left, and each stop as recorded.
  const recorded = recordedTimes(row, items);
  const timeline =
    timing && row.status !== "planned"
      ? tripTimeline(
          [
            ...calls
              .filter((c) => recorded.has(c.id))
              .sort((a, b) => recorded.get(a.id)! - recorded.get(b.id)!),
            ...calls.filter((c) => !recorded.has(c.id)),
          ],
          Math.max(
            startMin,
            (row.dispatchedAt && minuteOnTrip(row.tripDate, row.dispatchedAt)) ?? 0,
          ),
          timing,
          recorded,
        )
      : planned;
  const legs = new Map(planned?.stops.map((s) => [s.id, s.legKm]));
  const clock = new Map(timeline?.stops.map((s) => [s.id, s]));
  const late = (id: number) => (row.status === "done" ? 0 : (clock.get(id)?.lateMin ?? 0));
  const onTrip: Array<TripStopOnTrip> = [];
  const pickups: Array<TripPickup> = [];
  // Planned lines ride the whole trip: which drop they are for is not known yet. What a quick
  // stop drops off rides from the plant to it.
  let load =
    stops.reduce((n, s) => n + s.spots, 0) +
    lines.reduce((n, l) => n + l.pallets, 0) +
    pickupRows.reduce((n, p) => n + (p.kind === "dropoff" ? pickupPallets(p) : 0), 0);
  let peak = load;
  let weight =
    stops.reduce((n, s) => n + (s.weightLb ?? 0), 0) +
    lines.reduce((n, l) => n + (l.weightLb ?? 0), 0);
  let heaviest = weight;
  const collected = pickupRows.flatMap((p) => p.collections);
  items.forEach((it) => {
    const t = clock.get(it.stop ? it.stop.despatchNo : -it.pickup!.pickupId);
    const arriveAt = t?.arriveMin == null ? null : timeOfDay(t.arriveMin);
    if (it.stop) {
      onTrip.push({
        ...it.stop,
        seq: onTrip.length + 1,
        arriveAt,
        legKm: legs.get(it.stop.despatchNo) ?? null,
        lateMinutes: late(it.stop.despatchNo),
      });
      load -= it.stop.spots;
      weight -= it.stop.weightLb ?? 0;
    } else {
      const { seq: _seq, quickPallets: _quick, ...p } = it.pickup!;
      const pallets = pickupPallets(it.pickup!);
      pickups.push({
        ...p,
        afterStops: onTrip.length,
        pallets,
        weightLb: pickupWeight(it.pickup!),
        arriveAt,
        legKm: legs.get(-p.pickupId) ?? null,
      });
      load += p.kind === "dropoff" ? -pallets : pallets;
      peak = Math.max(peak, load);
      weight += p.collections.reduce((n, c) => n + (c.weightLb ?? 0), 0);
      heaviest = Math.max(heaviest, weight);
    }
  });
  return {
    tripNo: row.tripNo,
    tripDate: row.tripDate,
    status: row.status,
    truckCode: row.truckCode,
    truckName: row.truckName,
    floorSpots: row.floorSpots,
    stackHigh: row.stackHigh,
    maxWeightLb: row.maxWeightLb,
    driverCode: row.driverCode,
    driverName: row.driverName,
    departAt: row.departAt,
    notes: row.notes,
    stops: onTrip,
    lines,
    pickups,
    spotsUsed: peak,
    weightLb: round1(heaviest),
    weightEstimated:
      stops.some((s) => s.weightEstimated) ||
      [...lines, ...collected].some((l) => l.weightLb !== null),
    stopsWithoutWeight: stops.filter((s) => s.weightLb === null).length,
    linesWithoutWeight: [...lines, ...collected].filter((l) => l.weightLb === null).length,
    restrictionProblems: restrictionProblems(row, stops, lines),
    estimate:
      // With none of its places on the map there is nothing to reckon times or distance from.
      timeline && calls.some((c) => c.location !== null)
        ? {
            leavesAt: timeOfDay(timeline.startMin),
            ...backTimes(timeline.endMin, timeline.startMin, settings),
            ...(row.status === "done" ? { overMinutes: 0 } : {}),
            dayEndsAt: settings.dayEndsAt,
            totalKm: planned!.totalKm,
            lateStops: onTrip.filter((s) => s.lateMinutes > 0).length,
          }
        : null,
    dispatchedAt: row.dispatchedAt,
    doneAt: row.doneAt,
  };
};

const tripState = (tripNo: number, message: string) =>
  new InvalidState({ entity: "Trip", key: tripLabel(tripNo), message });

/** Trips and the day's load plan (docs/transport.md, "Trips"). */
export class TripService extends Context.Service<
  TripService,
  {
    readonly board: (date: IsoDate) => Effect.Effect<TripBoard>;
    /**
     * The trips `driverCode` has to make on `date`. Today's come after those of earlier days still
     * out, and those done so lately that the driver may still change what they recorded.
     */
    readonly driverTrips: (date: IsoDate, driverCode: string) => Effect.Effect<ReadonlyArray<Trip>>;
    readonly get: (tripNo: number) => Effect.Effect<Trip, NotFound>;
    readonly create: (
      input: CreateTripPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly update: (
      input: UpdateTripPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed>;
    readonly setStops: (
      input: SetTripStopsPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed>;
    readonly addStops: (
      input: AddTripStopsPayload,
    ) => Effect.Effect<Trip, NotFound | InvalidState | ValidationFailed>;
    readonly moveStop: (input: MoveTripStopPayload) => Effect.Effect<void, NotFound | InvalidState>;
    readonly setStatus: (
      tripNo: number,
      status: TripStatus,
    ) => Effect.Effect<Trip, NotFound | InvalidState, CurrentUser>;
    readonly setCalled: (
      tripNo: number,
      despatchNo: number,
      called: boolean,
    ) => Effect.Effect<Trip, NotFound>;
    readonly remove: (tripNo: number) => Effect.Effect<void, NotFound | InvalidState>;
    /** Addresses with deliveries of ours to come that are not on the map. */
    readonly unmappedPlaces: Effect.Effect<ReadonlyArray<UnmappedPlace>>;
    readonly plan: (
      input: PlanTripsPayload,
    ) => Effect.Effect<TripPlanResult, ValidationFailed, CurrentUser>;
    readonly list: (input: ListTripsPayload & PageBounds) => Effect.Effect<ReadonlyArray<Trip>>;
    readonly planLines: (
      input: PlanOrderLinesPayload,
    ) => Effect.Effect<void, NotFound | InvalidState>;
    readonly sheet: (tripNo: number) => Effect.Effect<TripSheet, NotFound>;
  }
>()("rl-one/transport/TripService") {
  static readonly layer = Layer.effect(
    TripService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const setup = yield* TransportSetupRepo;
      const collections = yield* CollectionTripService;

      const tripRows = (where: Statement.Fragment, lock = false) =>
        sql`
          ${sql.literal(TRIP_SELECT)} WHERE r.kind = 'delivery' AND ${where}
          ORDER BY r.trip_date, r.depart_at NULLS FIRST, r.trip_no
          ${lock ? sql`FOR UPDATE OF r` : sql``}
        `.pipe(Effect.flatMap(decodeTrips), Effect.orDie);

      const stopsOf = (tripNos: ReadonlyArray<number>) =>
        tripNos.length === 0
          ? Effect.succeed(new Map<number, Array<OrderedStop>>())
          : sql`
              ${sql.literal(stopSelect("every"))}
              WHERE ts.trip_no IN ${sql.in(tripNos)}
              ORDER BY ts.trip_no, ts.seq
            `.pipe(
              Effect.flatMap(decodeStops),
              Effect.orDie,
              Effect.map((rows) => {
                const byTrip = new Map<number, Array<OrderedStop>>();
                for (const row of rows) {
                  const list = byTrip.get(row.tripNo!) ?? [];
                  list.push({ stop: toStop(row), seq: row.seq! });
                  byTrip.set(row.tripNo!, list);
                }
                return byTrip;
              }),
            );

      const linesOf = (tripNos: ReadonlyArray<number>) =>
        tripNos.length === 0
          ? Effect.succeed(new Map<number, Array<TripLine>>())
          : sql`
              ${sql.literal(LINE_SELECT)} AND tol.trip_no IN ${sql.in(tripNos)}
              ORDER BY tol.trip_no, tol.seq
            `.pipe(
              Effect.flatMap(decodeLines),
              Effect.orDie,
              Effect.map((rows) => {
                const byTrip = new Map<number, Array<TripLine>>();
                for (const row of rows) {
                  const list = byTrip.get(row.tripNo) ?? [];
                  list.push(toLine(row));
                  byTrip.set(row.tripNo, list);
                }
                return byTrip;
              }),
            );

      const builtWhere = Effect.fn("TripService.built")(function* (where: Statement.Fragment) {
        const rows = yield* tripRows(where);
        const tripNos = rows.map((r) => r.tripNo);
        if (tripNos.length === 0) return { trips: [], settings: yield* setup.settings };
        // Independent reads: side by side rather than one round trip after another (inside a
        // write's transaction they queue on its connection, as before).
        const [stops, lines, pickups, settings] = yield* Effect.all(
          [stopsOf(tripNos), linesOf(tripNos), collections.pickupsOf(tripNos), setup.settings],
          { concurrency: "unbounded" },
        );
        const built = rows.map((r) =>
          buildTrip(
            r,
            stops.get(r.tripNo) ?? [],
            lines.get(r.tripNo) ?? [],
            pickups.get(r.tripNo) ?? [],
            settings,
          ),
        );
        return { trips: built, settings };
      });

      /**
       * Collection trips not back yet. RL One has no times for them beyond when they leave.
       */
      const collectionTripsWhere = (where: Statement.Fragment) =>
        sql<TimedTrip>`
          SELECT r.trip_no AS "tripNo", r.trip_date::text AS "tripDate", r.status,
                 r.truck_code AS "truckCode", t.name AS "truckName", r.driver_code AS "driverCode",
                 dr.name AS "driverName", r.depart_at AS "departAt", NULL AS estimate,
                 (SELECT count(*) FROM trip_collections tc WHERE tc.trip_no = r.trip_no)::int AS calls
          FROM trips r JOIN trucks t ON t.code = r.truck_code
          LEFT JOIN drivers dr ON dr.code = r.driver_code
          WHERE r.kind = 'collection' AND r.status <> 'done' AND ${where}
          ORDER BY r.trip_no
        `.pipe(Effect.orDie);
      const collectionTripsOn = (date: IsoDate) =>
        collectionTripsWhere(sql`r.trip_date = ${date}::date`);

      /** Trips not back yet, on a day and with a driver or truck of `trips`. */
      const sameDayAndCrew = (trips: ReadonlyArray<Trip>) => {
        const drivers = trips.flatMap((t) => (t.driverCode === null ? [] : [t.driverCode]));
        return sql.and([
          sql`r.status <> 'done'`,
          sql`r.trip_date::text IN ${sql.in([...new Set(trips.map((t) => t.tripDate))])}`,
          sql.or([
            sql`r.truck_code IN ${sql.in([...new Set(trips.map((t) => t.truckCode))])}`,
            ...(drivers.length === 0
              ? []
              : [sql`r.driver_code IN ${sql.in([...new Set(drivers)])}`]),
          ]),
        ]);
      };

      const tripsWhere = Effect.fn("TripService.trips")(function* (where: Statement.Fragment) {
        const { trips, settings } = yield* builtWhere(where);
        // Those still to go or out, against every trip of their day with their driver or truck.
        const live = trips.filter((t) => t.status !== "done");
        if (live.length === 0) return trips;
        const [others, collecting] = yield* Effect.all(
          [
            builtWhere(
              sql`${sameDayAndCrew(live)} AND r.trip_no NOT IN ${sql.in(trips.map((t) => t.tripNo))}`,
            ),
            collectionTripsWhere(sameDayAndCrew(live)),
          ],
          { concurrency: "unbounded" },
        );
        const day = [...[...live, ...others.trips].map(timedTrip), ...collecting];
        return trips.map((t) => ({ ...t, clashes: clashesOf(timedTrip(t), day, settings) }));
      });

      /**
       * Own-truck despatches on no trip (never one the supplier delivers): those of the date, and on
       * every day until they go again, any that came back undelivered by then (docs/transport.md, "Not delivered") and any taken
       * off a trip once shipped ("Shipped, not on a trip"). One signed for since has arrived.
       */
      const waiting = (date: string) =>
        sql`
          ${sql.literal(stopSelect("open"))}
          WHERE d.status = 'confirmed' AND ${sql.literal(ON_OUR_TRUCK("d"))}
            AND (d.despatch_date = ${date}::date
                 OR (cb.captured_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date <= ${date}::date
                 OR (${sql.literal(offTripSql("d"))}
                     AND least(d.despatch_date, d.off_trip_date) <= ${date}::date))
            AND ts.despatch_no IS NULL AND ${sql.literal(signedAtSql("d"))} IS NULL
          ORDER BY d.despatch_no
        `.pipe(
          Effect.flatMap(decodeStops),
          Effect.orDie,
          Effect.map((rows) => rows.map(toStop)),
        );

      const board = Effect.fn("TripService.board")(function* (date: IsoDate) {
        const [trips, stops, left] = yield* Effect.all(
          [
            tripsWhere(sql`r.trip_date = ${date}::date`),
            waiting(date),
            date === businessDate() ? leftBefore(sql, date) : Effect.succeed([]),
          ],
          { concurrency: "unbounded" },
        );
        return { date, trips, waiting: stops, left };
      });

      const driverTrips = (date: IsoDate, driverCode: string) =>
        tripsWhere(
          sql`r.driver_code = ${driverCode} AND ${tripsToDrive(sql, date, businessDate())}`,
        );

      const get = Effect.fn("TripService.get")(function* (tripNo: number) {
        const [trip] = yield* tripsWhere(sql`r.trip_no = ${tripNo}`);
        if (!trip) return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
        return trip;
      });

      const lockTrip = Effect.fn("TripService.lockTrip")(function* (tripNo: number) {
        const [row] = yield* tripRows(sql`r.trip_no = ${tripNo}`, true);
        if (!row) return yield* new NotFound({ entity: "Trip", key: tripLabel(tripNo) });
        return row;
      });

      const activeTruck = Effect.fn("TripService.activeTruck")(function* (code: string) {
        const [truck] = (yield* setup.listTrucks(true)).filter((t) => t.code === code);
        if (!truck) return yield* new NotFound({ entity: "Truck", key: code });
        if (!truck.active)
          return yield* new ValidationFailed({ message: `${truck.name} is retired` });
        return truck;
      });

      const activeDriver = Effect.fn("TripService.activeDriver")(function* (code: string) {
        const [driver] = (yield* setup.listDrivers(true)).filter((d) => d.code === code);
        if (!driver) return yield* new NotFound({ entity: "Driver", key: code });
        if (!driver.active)
          return yield* new ValidationFailed({ message: `${driver.name} is retired` });
        return driver;
      });

      /** BOLs taken off trip `tripNo` once shipped wait for another, wherever they are looked for. */
      const noteOffTrip = (tripNo: number, despatchNos: ReadonlyArray<number>) =>
        despatchNos.length === 0
          ? Effect.void
          : sql`
              UPDATE despatch_notes
              SET off_trip_no = ${tripNo},
                  off_trip_date = (SELECT trip_date FROM trips WHERE trip_no = ${tripNo})
              WHERE despatch_no IN ${sql.in(despatchNos)}
            `.pipe(Effect.orDie, Effect.asVoid);

      const backOnTrip = (despatchNos: ReadonlyArray<number>) =>
        despatchNos.length === 0
          ? Effect.void
          : sql`
              UPDATE despatch_notes SET off_trip_no = NULL, off_trip_date = NULL
              WHERE despatch_no IN ${sql.in(despatchNos)} AND off_trip_no IS NOT NULL
            `.pipe(Effect.orDie, Effect.asVoid);

      const stopNos = (tripNo: number) =>
        readOrder(sql, tripNo).pipe(
          Effect.map((order) => order.flatMap((o) => (o.kind === "stop" ? [o.despatchNo] : []))),
        );

      /**
       * Replace the trip's stops, with its collection stops placed among them (`placed`, else
       * after the stop each followed). Call-ahead ticks stay with their despatch. Runs inside
       * the caller's transaction, with the trip locked.
       */
      const writeStops = Effect.fn("TripService.writeStops")(function* (
        tripNo: number,
        stops: SetTripStopsPayload["stops"],
        placed?: SetTripStopsPayload["pickups"],
      ) {
        const nos = stops.map((s) => s.despatchNo);
        const twice = nos.find((no, i) => nos.indexOf(no) !== i);
        if (twice !== undefined)
          return yield* new ValidationFailed({ message: `BOL ${twice} is on the trip twice` });
        const rows =
          nos.length === 0
            ? []
            : yield* sql`${sql.literal(stopSelect("open"))} WHERE d.despatch_no IN ${sql.in(nos)}`.pipe(
                Effect.flatMap(decodeStops),
                Effect.orDie,
              );
        const byNo = new Map(rows.map((r) => [r.despatchNo, r]));
        for (const no of nos) {
          const row = byNo.get(no);
          if (!row) return yield* new NotFound({ entity: "Despatch", key: String(no) });
          if (row.status !== "confirmed") return yield* tripState(tripNo, `BOL ${no} is cancelled`);
          if (row.deliveryMethod !== "own_truck")
            return yield* tripState(tripNo, `BOL ${no} doesn't go on our truck`);
          // One put on before stays until it is taken off, so the rest of the trip can change.
          if (row.supplierDelivers && row.tripNo !== tripNo)
            return yield* tripState(
              tripNo,
              `The supplier delivers BOL ${no} straight to the customer, so it needs no trip`,
            );
          if (row.tripNo !== null && row.tripNo !== tripNo)
            return yield* tripState(tripNo, `BOL ${no} is on ${tripLabel(row.tripNo)}`);
        }
        const current = yield* readOrder(sql, tripNo);
        const pickupIds = current.flatMap((o) => (o.kind === "pickup" ? [o.pickupId] : []));
        if (placed !== undefined) {
          const given = placed.map((p) => p.pickupId);
          if (
            given.length !== pickupIds.length ||
            new Set(given).size !== given.length ||
            given.some((id) => !pickupIds.includes(id))
          )
            return yield* new ValidationFailed({
              message: "Place every collection stop of the trip, each once",
            });
        }
        yield* Effect.gen(function* () {
          yield* sql`DELETE FROM trip_stops WHERE trip_no = ${tripNo}`.pipe(Effect.orDie);
          let seq = 0;
          for (const stop of stops) {
            const before = byNo.get(stop.despatchNo)!;
            const spots =
              stop.spots === undefined ? (before.spotsSet ? before.spots : null) : stop.spots;
            yield* sql`
              INSERT INTO trip_stops (trip_no, seq, despatch_no, spots, called_at)
              VALUES (${tripNo}, ${++seq}, ${stop.despatchNo}, ${spots}, ${before.calledAt})
            `.pipe(Effect.orDie);
          }
          if (pickupIds.length > 0) yield* writeOrder(sql, tripNo, arrange(current, nos, placed));
        }).pipe(notingTripOrder(sql, tripNo));
        yield* noteOffTrip(
          tripNo,
          current.flatMap((o) =>
            o.kind === "stop" && !nos.includes(o.despatchNo) ? [o.despatchNo] : [],
          ),
        );
        yield* backOnTrip(nos);
      });

      const touch = (tripNo: number) =>
        sql`UPDATE trips SET updated_at = now() WHERE trip_no = ${tripNo}`.pipe(Effect.orDie);

      const insertTrip = Effect.fn("TripService.insertTrip")(function* (trip: {
        tripDate: string;
        truckCode: string;
        driverCode: string | null;
        departAt: string | null;
        notes: string;
      }) {
        const tripNo = yield* sequences.next("trip");
        const createdBy = yield* actorId;
        yield* sql`
          INSERT INTO trips (trip_no, trip_date, truck_code, driver_code, depart_at, notes,
                             created_by)
          VALUES (${tripNo}, ${trip.tripDate}::date, ${trip.truckCode}, ${trip.driverCode},
                  ${trip.departAt}, ${trip.notes}, ${createdBy})
        `.pipe(Effect.orDie);
        return tripNo;
      });

      const create = Effect.fn("TripService.create")(function* (input: CreateTripPayload) {
        const truck = yield* activeTruck(input.truckCode);
        const driverCode =
          input.driverCode === undefined ? truck.usualDriverCode : input.driverCode;
        if (input.driverCode) yield* activeDriver(input.driverCode);
        const tripNo = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const tripNo = yield* insertTrip({
                tripDate: input.tripDate,
                truckCode: truck.code,
                driverCode,
                departAt: input.departAt ?? null,
                notes: input.notes?.trim() ?? "",
              });
              if (input.despatchNos && input.despatchNos.length > 0) {
                yield* writeStops(
                  tripNo,
                  input.despatchNos.map((despatchNo) => ({ despatchNo })),
                );
              }
              return tripNo;
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      const update = Effect.fn("TripService.update")(function* (input: UpdateTripPayload) {
        if (input.truckCode !== undefined) yield* activeTruck(input.truckCode);
        if (input.driverCode) yield* activeDriver(input.driverCode);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* lockTrip(input.tripNo);
              if (row.status !== "planned")
                return yield* tripState(
                  row.tripNo,
                  "The trip has left: put it back to planned to change it",
                );
              const columns = {
                ...(input.truckCode === undefined ? {} : { truck_code: input.truckCode }),
                ...(input.driverCode === undefined ? {} : { driver_code: input.driverCode }),
                ...(input.departAt === undefined ? {} : { depart_at: input.departAt }),
                ...(input.notes === undefined ? {} : { notes: input.notes.trim() }),
              };
              if (Object.keys(columns).length > 0) {
                yield* sql`
                  UPDATE trips SET ${sql.update(columns)}, updated_at = now()
                  WHERE trip_no = ${input.tripNo}
                `.pipe(Effect.orDie);
              }
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(input.tripNo).pipe(Effect.orDie);
      });

      const setStops = Effect.fn("TripService.setStops")(function* (input: SetTripStopsPayload) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* lockTrip(input.tripNo);
              if (row.status !== "planned")
                return yield* tripState(
                  row.tripNo,
                  "The trip has left: put it back to planned to change its stops",
                );
              if (input.seen !== undefined) {
                const now = (yield* readOrder(sql, input.tripNo)).flatMap((o) =>
                  o.kind === "stop" ? [o.despatchNo] : [],
                );
                if (now.join() !== input.seen.join())
                  return yield* tripState(
                    row.tripNo,
                    "Someone else has just changed its stops. Look at the trip again, then make your change",
                  );
              }
              yield* writeStops(input.tripNo, input.stops, input.pickups);
              yield* touch(input.tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(input.tripNo).pipe(Effect.orDie);
      });

      const addStops = Effect.fn("TripService.addStops")(function* (input: AddTripStopsPayload) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* lockTrip(input.tripNo);
              if (row.status !== "planned")
                return yield* tripState(
                  row.tripNo,
                  "The trip has left: put it back to planned to change its stops",
                );
              // Read with the trip locked, so two people adding at once both get theirs on.
              const on = (yield* readOrder(sql, input.tripNo)).flatMap((o) =>
                o.kind === "stop" ? [o.despatchNo] : [],
              );
              const added = [...new Set(input.despatchNos)].filter((no) => !on.includes(no));
              if (added.length === 0) return;
              yield* writeStops(
                input.tripNo,
                [...on, ...added].map((despatchNo) => ({ despatchNo })),
              );
              yield* touch(input.tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(input.tripNo).pipe(Effect.orDie);
      });

      const moveStop = Effect.fn("TripService.moveStop")(function* (input: MoveTripStopPayload) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [bol] = yield* sql<{ tripNo: number | null }>`
                SELECT ts.trip_no AS "tripNo" FROM despatch_notes d
                LEFT JOIN trip_stops ts ON ts.despatch_no = d.despatch_no
                                       AND ts.not_delivered_id IS NULL
                WHERE d.despatch_no = ${input.despatchNo}
                FOR UPDATE OF d
              `.pipe(Effect.orDie);
              if (!bol)
                return yield* new NotFound({ entity: "Despatch", key: String(input.despatchNo) });
              if (bol.tripNo === input.tripNo) return;
              // Both trips, always the lower number first, so two moves can't wait on each other.
              const nos = [bol.tripNo, input.tripNo].filter((no) => no !== null);
              const rows = new Map<number, TripRow>();
              for (const no of nos.sort((a, b) => a - b)) rows.set(no, yield* lockTrip(no));
              for (const row of rows.values())
                if (row.status !== "planned")
                  return yield* tripState(
                    row.tripNo,
                    `${tripLabel(row.tripNo)} has left: put it back to planned to change its stops`,
                  );
              for (const no of nos) {
                const stops = (yield* stopNos(no)).filter((n) => n !== input.despatchNo);
                yield* no === input.tripNo
                  ? Effect.void
                  : writeStops(
                      no,
                      stops.map((despatchNo) => ({ despatchNo })),
                    ).pipe(Effect.andThen(touch(no)));
              }
              if (input.tripNo !== null) {
                const stops = [...(yield* stopNos(input.tripNo)), input.despatchNo];
                yield* writeStops(
                  input.tripNo,
                  stops.map((despatchNo) => ({ despatchNo })),
                );
                yield* touch(input.tripNo);
              }
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", (e) => Effect.die(e)),
            // Its stops as they are, one moved: nothing typed that could be wrong.
            Effect.catchTag("ValidationFailed", (e) => Effect.die(e)),
          );
      });

      /** The truck did not leave after all, so its BOLs go where their address says now. */
      const followAddressesAgain = (tripNo: number) =>
        Effect.gen(function* () {
          yield* sql`
            UPDATE trip_stops SET sent_address = NULL, sent_location = NULL
            WHERE trip_no = ${tripNo} AND sent_address IS NOT NULL
          `;
          yield* sql`
            UPDATE despatch_notes n SET kept_address = NULL, kept_location = NULL
            WHERE n.kept_address IS NOT NULL AND NOT bol_has_gone(n)
              AND n.despatch_no IN (SELECT despatch_no FROM trip_stops WHERE trip_no = ${tripNo})
          `;
        }).pipe(Effect.orDie);

      const MOVES: Record<TripStatus, ReadonlyArray<TripStatus>> = {
        planned: ["dispatched"],
        dispatched: ["done", "planned"],
        done: ["dispatched"],
      };

      const setStatus = Effect.fn("TripService.setStatus")(function* (
        tripNo: number,
        status: TripStatus,
      ) {
        const by = yield* actorId;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* lockTrip(tripNo);
              if (row.status === status) return;
              if (!MOVES[row.status].includes(status))
                return yield* tripState(tripNo, `A ${row.status} trip can't be marked ${status}`);
              if (status === "planned") {
                const [delivered] = yield* sql`
                  SELECT count(*)::int AS n FROM trip_stops ts
                  WHERE ts.trip_no = ${tripNo} AND ${sql.literal(STOP_DONE)}
                `.pipe(Effect.orDie);
                if (Number(delivered?.n ?? 0) > 0)
                  return yield* tripState(tripNo, "Deliveries are recorded on it, so it stays out");
                const [collected] = yield* sql`
                  SELECT count(*)::int AS n FROM trip_collections
                  WHERE trip_no = ${tripNo} AND collected_qty IS NOT NULL
                `.pipe(Effect.orDie);
                if (Number(collected?.n ?? 0) > 0)
                  return yield* tripState(
                    tripNo,
                    "Collections are recorded on it, so it stays out",
                  );
              }
              if (status === "dispatched" && row.status === "planned") {
                const [stops] = yield* sql`
                  SELECT ((SELECT count(*) FROM trip_stops WHERE trip_no = ${tripNo})
                          + (SELECT count(*) FROM trip_pickups WHERE trip_no = ${tripNo}))::int AS n
                `.pipe(Effect.orDie);
                if (Number(stops?.n ?? 0) === 0)
                  return yield* tripState(tripNo, "The trip has no stops");
              }
              yield* sql`
                UPDATE trips
                SET status = ${status},
                    dispatched_at = CASE WHEN ${status} = 'planned' THEN NULL
                                         WHEN ${status} = 'dispatched' AND ${row.status} = 'planned'
                                           THEN now()
                                         ELSE dispatched_at END,
                    done_at = CASE WHEN ${status} = 'done' THEN now() ELSE NULL END,
                    updated_at = now()
                WHERE trip_no = ${tripNo}
              `.pipe(Effect.orDie);
              if (status === "planned") yield* followAddressesAgain(tripNo);
              // Done: the order lines planned on it that did not ship go back to unplanned,
              // as OrderlineBOX's Complete releases items not despatched.
              // Its collection stops' lines are collected, as a collection trip's are.
              if (status === "done") {
                yield* sql`DELETE FROM trip_order_lines WHERE trip_no = ${tripNo}`.pipe(
                  Effect.orDie,
                );
                yield* collections.finishCollections(tripNo, by);
                // Back at the plant: its quick stops were made.
                yield* sql`
                  UPDATE trip_pickups SET done_at = now(), done_by = ${by}
                  WHERE trip_no = ${tripNo} AND kind <> 'collect' AND done_at IS NULL
                `.pipe(Effect.orDie);
              }
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      const setCalled = Effect.fn("TripService.setCalled")(function* (
        tripNo: number,
        despatchNo: number,
        called: boolean,
      ) {
        const rows = yield* sql`
          UPDATE trip_stops
          SET called_at = CASE WHEN ${called} THEN coalesce(called_at, now()) END
          WHERE trip_no = ${tripNo} AND despatch_no = ${despatchNo}
          RETURNING despatch_no
        `.pipe(Effect.orDie);
        if (rows.length === 0)
          return yield* new NotFound({
            entity: "Trip stop",
            key: `${tripLabel(tripNo)} BOL ${despatchNo}`,
          });
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      /**
       * Before trip `tripNo` (on `date`) is deleted, the stops put on it from the delivery board
       * go back to the day with no trip: a quick stop as it is, a PO pickup with its lines
       * waiting on it (docs/transport.md, "Board stops"). Collection stops made on the trip
       * go with it, as before.
       */
      const releaseBoardStops = (tripNo: number, date: string) =>
        Effect.gen(function* () {
          yield* sql`
            INSERT INTO trip_pickup_lines (pickup_id, purchase_order_line_id, seq)
            SELECT tc.pickup_id, tc.purchase_order_line_id,
                   row_number() OVER (PARTITION BY tc.pickup_id ORDER BY tc.seq)
            FROM trip_collections tc JOIN trip_pickups p ON p.id = tc.pickup_id
            WHERE tc.trip_no = ${tripNo} AND p.lane IS NOT NULL
          `;
          yield* sql`
            UPDATE trip_pickups
            SET trip_no = NULL, seq = NULL, lane = 'day', plan_date = ${date}::date,
                updated_at = now()
            WHERE trip_no = ${tripNo} AND (kind <> 'collect' OR lane IS NOT NULL)
          `;
        }).pipe(Effect.orDie);

      const remove = Effect.fn("TripService.remove")(function* (tripNo: number) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* lockTrip(tripNo);
              if (row.status !== "planned")
                return yield* tripState(tripNo, "Only a planned trip can be deleted");
              yield* releaseBoardStops(tripNo, row.tripDate);
              yield* noteOffTrip(tripNo, yield* stopNos(tripNo));
              yield* sql`DELETE FROM trips WHERE trip_no = ${tripNo}`.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      /** The day's plan; with `apply`, saved inside the caller's transaction. */
      const planDay = Effect.fn("TripService.planDay")(function* (input: PlanTripsPayload) {
        const saved = yield* setup.settings;
        // The dispatcher may give this plan times of its own.
        const settings = {
          ...saved,
          departAt: input.departAt ?? saved.departAt,
          dayEndsAt: input.dayEndsAt ?? saved.dayEndsAt,
        };
        const times = { departAt: settings.departAt, dayEndsAt: settings.dayEndsAt };
        const timing = timingOf(settings);
        if (!timing)
          return yield* new ValidationFailed({
            message: "Put the plant on the map in Setup > Transport first",
          });
        const allTrucks = yield* setup.listTrucks(false);
        // Trucks out on a collection trip that day and not back: they run no deliveries
        // unless named (docs/transport.md, "Collection trips").
        const collectingRows = yield* collectionTripsOn(input.date);
        const collecting = collectingRows.flatMap((r) => {
          const truck = allTrucks.find((t) => t.code === r.truckCode);
          return truck
            ? [{ truckCode: truck.code, truckName: truck.name, tripNo: Number(r.tripNo) }]
            : [];
        });
        const trucks = input.truckCodes
          ? input.truckCodes.map((code) => allTrucks.find((t) => t.code === code))
          : allTrucks.filter((t) => !collecting.some((c) => c.truckCode === t.code));
        const missing = input.truckCodes?.find((_, i) => !trucks[i]);
        if (missing !== undefined)
          return yield* new ValidationFailed({ message: `${missing} is not an active truck` });
        const fleet = trucks.filter((t) => t !== undefined);
        // Every truck is out collecting: nothing to plan with until one is named.
        if (fleet.length === 0 && collecting.length > 0)
          return { ...times, trips: [], notPlanned: [], kept: [], replaced: [], collecting };
        if (fleet.length === 0)
          return yield* new ValidationFailed({ message: "Add a truck in Setup > Transport first" });

        const day = yield* board(input.date);
        // A planned trip with order lines planned on it, or a stop that is not a drop, stays as
        // it is: its truck goes on to the next trip when it is back, as one already out does.
        const stays = (t: Trip) => t.lines.length > 0 || t.pickups.length > 0;
        const kept = day.trips.filter((t) => t.status === "planned" && stays(t));
        const planned = day.trips.filter((t) => t.status === "planned" && !stays(t));
        const stops: Array<TripStop> = [
          ...day.waiting,
          ...planned.flatMap((t) => t.stops).filter((s) => !s.supplierDelivers),
        ];
        // A truck already out that day starts its next trip when it is back and reloaded.
        const freeAt: Record<string, number> = {};
        for (const trip of day.trips) {
          if (planned.includes(trip)) continue;
          // One it keeps with nothing on the map still has its truck when it leaves.
          const empty = trip.stops.length + trip.lines.length + trip.pickups.length === 0;
          if (empty && !kept.includes(trip)) continue;
          // As it came back, else as it should.
          const back =
            (trip.doneAt && minuteOnTrip(trip.tripDate, trip.doneAt)) ??
            tripSpan(timedTrip(trip), saved)[1];
          freeAt[trip.truckCode] = Math.max(
            freeAt[trip.truckCode] ?? 0,
            back + timing.reloadMinutes,
          );
        }
        const result = planTrips({
          stops: stops.map(planStop),
          // A truck that stacks takes its floor spots times how many high.
          trucks: fleet.map((t) => ({ ...t, floorSpots: truckPallets(t) })),
          timing,
          startMin: minutesOfDay(settings.departAt),
          endMin: dayEndMinute(settings),
          freeAt,
        });
        const byNo = new Map(stops.map((s) => [s.despatchNo, s]));
        // Who is on the road when, on the trips that stay and then on each one planned here: a
        // truck's usual driver takes its trip only when they are on no other then.
        const staying = day.trips.filter((t) => !planned.includes(t)).map(timedTrip);
        const busy = [...staying, ...(yield* collectionTripsOn(input.date))].flatMap((t) =>
          t.driverCode === null || t.status === "done"
            ? []
            : [
                {
                  driverCode: t.driverCode,
                  tripNo: t.tripNo as number | null,
                  truckCode: t.truckCode,
                  truckName: t.truckName,
                  span: tripSpan(t, saved),
                },
              ],
        );
        const proposed = result.trips.map((t) => {
          const truck = fleet.find((f) => f.code === t.truckCode)!;
          const on = t.stopIds.map((id) => byNo.get(id)!);
          const span = [t.startMin, t.timeline.endMin] as const;
          const clash = busy.find(
            (b) =>
              b.driverCode === truck.usualDriverCode &&
              b.truckCode !== truck.code &&
              b.span[0] < span[1] &&
              span[0] < b.span[1],
          );
          const driverCode = clash ? null : truck.usualDriverCode;
          if (driverCode !== null)
            busy.push({
              driverCode,
              tripNo: null,
              truckCode: truck.code,
              truckName: truck.name,
              span,
            });
          const clock = new Map(t.timeline.stops.map((s) => [s.id, s]));
          return {
            truck,
            driverCode,
            driverBusy: clash
              ? {
                  driverName: truck.usualDriverName ?? clash.driverCode,
                  tripNo: clash.tripNo,
                  truckName: clash.truckName,
                }
              : null,
            planned: on.map((s): PlannedStop => {
              const at = clock.get(s.despatchNo);
              const unmet = unmetRestrictions(truck, s.restrictions);
              return {
                despatchNo: s.despatchNo,
                customerName: s.customerName,
                shipTo: s.deliverTo.name === s.customerName ? "" : s.deliverTo.name,
                city: s.deliverTo.city,
                customerPos: s.customerPos,
                wanted: deliveryTimeText(s),
                arriveAt: at?.arriveMin == null ? null : timeOfDay(at.arriveMin),
                lateMinutes: at?.lateMin ?? 0,
                unmet,
                toArrange: s.restrictions.filter((r) => r !== "tail_lift" && r !== "short_vehicle"),
                callFirst: s.callAhead && s.calledAt === null,
              };
            }),
            departAt: timeOfDay(t.startMin),
            ...backTimes(t.timeline.endMin, t.startMin, settings),
            totalKm: t.timeline.totalKm,
            spots: on.reduce((n, s) => n + s.spots, 0),
            weightLb: round1(on.reduce((n, s) => n + (s.weightLb ?? 0), 0)),
            weightEstimated: on.some((s) => s.weightEstimated),
            stops: on,
          };
        });

        // With no trip to put in their place, the planned trips stay.
        const replaced = proposed.length === 0 ? [] : planned;

        const made: Array<number> = [];
        if (input.apply === true) {
          const nos = replaced.map((t) => t.tripNo);
          if (
            input.replaces !== undefined &&
            (nos.length !== input.replaces.length ||
              nos.some((no) => !input.replaces!.includes(no)))
          )
            return yield* new ValidationFailed({
              message:
                "The day's trips have changed since this plan was made. Look at the new plan, then use it",
            });
          for (const t of replaced)
            yield* noteOffTrip(
              t.tripNo,
              t.stops.map((s) => s.despatchNo),
            );
          yield* backOnTrip(proposed.flatMap((p) => p.stops.map((s) => s.despatchNo)));
          if (nos.length > 0)
            yield* sql`DELETE FROM trips WHERE trip_no IN ${sql.in(nos)}`.pipe(Effect.orDie);
          for (const p of proposed) {
            const tripNo = yield* insertTrip({
              tripDate: input.date,
              truckCode: p.truck.code,
              driverCode: p.driverCode,
              departAt: p.departAt === saved.departAt ? null : p.departAt,
              notes: "",
            });
            let seq = 0;
            for (const s of p.stops) {
              yield* sql`
                INSERT INTO trip_stops (trip_no, seq, despatch_no, spots, called_at)
                VALUES (${tripNo}, ${++seq}, ${s.despatchNo},
                        ${s.spotsSet ? s.spots : null}, ${s.calledAt})
              `.pipe(Effect.orDie);
            }
            made.push(tripNo);
          }
        }

        return {
          ...times,
          trips: proposed.map((p, i) => ({
            truckCode: p.truck.code,
            truckName: p.truck.name,
            driverName: p.driverCode === null ? null : p.truck.usualDriverName,
            driverBusy: p.driverBusy,
            departAt: p.departAt,
            backAt: p.backAt,
            backNextDay: p.backNextDay,
            overMinutes: p.overMinutes,
            totalKm: p.totalKm,
            spots: p.spots,
            weightLb: p.weightLb,
            weightEstimated: p.weightEstimated,
            despatchNos: p.stops.map((s) => s.despatchNo),
            stops: p.planned,
            tripNo: made[i] ?? null,
          })),
          notPlanned: result.notPlanned.map((n) => ({ despatchNo: n.id, reason: n.reason })),
          kept: kept.map((t) => t.tripNo),
          replaced: replaced.map((t) => ({
            tripNo: t.tripNo,
            truckName: t.truckName,
            driverName: t.driverName,
            departAt: t.departAt,
            notes: t.notes,
            despatchNos: t.stops.map((s) => s.despatchNo),
          })),
          collecting,
        };
      });

      const plan = Effect.fn("TripService.plan")(function* (input: PlanTripsPayload) {
        // Used, it is worked out and saved in one transaction with the day's planned trips
        // locked, so an order line planned onto one meanwhile is kept, not deleted with it.
        return yield* input.apply === true
          ? sql
              .withTransaction(
                holdNumbers(sql, "trip").pipe(
                  Effect.andThen(
                    tripRows(sql`r.trip_date = ${input.date}::date AND r.status = 'planned'`, true),
                  ),
                  Effect.andThen(planDay(input)),
                ),
              )
              .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)))
          : planDay(input);
      });

      /**
       * Where BOLs still to be delivered and open order lines of ours go that is not on the map. A
       * BOL whose trip is done, or shipped long ago with nothing recorded, is taken as delivered.
       */
      const unmappedPlaces = sql`
        SELECT q."customerCode", c.name AS "customerName", q.address_id AS "deliveryAddressId",
               ${sql.literal(SHIP_TO_ADDRESS)} AS "deliverTo",
               (count(*) FILTER (WHERE q.bol))::int AS bols,
               (count(*) FILTER (WHERE NOT q.bol))::int AS "orderLines",
               min(q.wanted)::text AS "nextOn"
        FROM (
          SELECT d.customer_code AS "customerCode", d.delivery_address_id AS address_id,
                 true AS bol, d.despatch_date AS wanted
          FROM despatch_notes d
          WHERE d.status = 'confirmed' AND ${sql.literal(ON_OUR_TRUCK("d"))}
            AND d.despatch_date >= ${businessDate()}::date - 14
            -- One that keeps where it was sent does not follow a place given to the address now.
            AND d.kept_address IS NULL
            AND NOT EXISTS (SELECT 1 FROM trip_stops ts WHERE ts.despatch_no = d.despatch_no
                              AND ts.not_delivered_id IS NULL AND ts.sent_address IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
            AND NOT EXISTS (SELECT 1 FROM despatch_proofs dp WHERE dp.despatch_no = d.despatch_no)
            AND NOT EXISTS (SELECT 1 FROM trip_stops ts JOIN trips r ON r.trip_no = ts.trip_no
                            WHERE ts.despatch_no = d.despatch_no AND r.status = 'done'
                              AND ts.not_delivered_id IS NULL)
          UNION ALL
          SELECT so.customer_code, ${sql.literal(LINE_SHIP_TO())}, false, ${sql.literal(nextDueOn("sol"))}
          FROM sales_order_lines sol
          JOIN sales_orders so ON so.order_no = sol.order_no
          JOIN customers oc ON oc.code = so.customer_code
          JOIN parts p ON p.id = sol.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          WHERE sol.status = 'open' AND sol.quantity > sol.despatched_qty
            AND oc.delivery_method = 'own_truck'
            AND v.bought_in_type IS DISTINCT FROM 'supplier_despatch'
            AND (${sql.literal(DROP_SHIP_PO("sol.id"))}) IS NULL
        ) q
        JOIN customers c ON c.code = q."customerCode"
        LEFT JOIN delivery_addresses da ON da.id = q.address_id
        WHERE CASE WHEN da.id IS NULL THEN c.latitude ELSE da.latitude END IS NULL
        GROUP BY q."customerCode", q.address_id, c.code, da.id
        ORDER BY min(q.wanted) NULLS LAST, c.name, q.address_id NULLS FIRST
        LIMIT ${UNMAPPED_PLACES_LIMIT}
      `.pipe(
        Effect.flatMap(decodePlaces),
        Effect.orDie,
        Effect.withSpan("TripService.unmappedPlaces"),
      );

      const list = Effect.fn("TripService.list")(function* (input: ListTripsPayload & PageBounds) {
        const statuses: ReadonlyArray<TripStatus> | null =
          input.status === undefined
            ? null
            : input.status === "outstanding"
              ? ["planned", "dispatched"]
              : [input.status];
        const filters = [
          sql`r.kind = 'delivery'`,
          ...(input.from === undefined ? [] : [sql`r.trip_date >= ${input.from}::date`]),
          ...(input.to === undefined ? [] : [sql`r.trip_date <= ${input.to}::date`]),
          ...(statuses === null ? [] : [sql`r.status IN ${sql.in(statuses)}`]),
          ...(input.truckCode === undefined ? [] : [sql`r.truck_code = ${input.truckCode}`]),
          ...(input.driverCode === undefined ? [] : [sql`r.driver_code = ${input.driverCode}`]),
        ];
        const nos = yield* sql<{ tripNo: number }>`
          SELECT r.trip_no AS "tripNo" FROM trips r
          WHERE ${sql.and(filters)}
          ORDER BY r.trip_date DESC, r.trip_no DESC
          LIMIT ${input.limit ?? TRIP_LIST_LIMIT} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.orDie);
        if (nos.length === 0) return [];
        return yield* tripsWhere(sql`r.trip_no IN ${sql.in(nos.map((n) => n.tripNo))}`);
      });

      const planLines = Effect.fn("TripService.planLines")(function* (
        input: PlanOrderLinesPayload,
      ) {
        const ids = [...new Set(input.salesOrderLineIds)];
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              if (input.tripNo !== null) {
                const row = yield* lockTrip(input.tripNo);
                if (row.status !== "planned")
                  return yield* tripState(
                    row.tripNo,
                    "The trip has left: put it back to planned to plan lines onto it",
                  );
              }
              const lines = yield* sql<{
                id: number;
                orderNo: number;
                lineNo: number;
                open: boolean;
                tripNo: number | null;
                tripStatus: string | null;
              }>`
                SELECT sol.id, sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                       (sol.status = 'open' AND sol.quantity > sol.despatched_qty) AS open,
                       tol.trip_no AS "tripNo", tr.status AS "tripStatus"
                FROM sales_order_lines sol
                LEFT JOIN trip_order_lines tol ON tol.sales_order_line_id = sol.id
                LEFT JOIN trips tr ON tr.trip_no = tol.trip_no
                WHERE sol.id IN ${sql.in(ids)}
                FOR UPDATE OF sol
              `.pipe(Effect.orDie);
              const byId = new Map(lines.map((l) => [l.id, l]));
              for (const id of ids) {
                const line = byId.get(id);
                if (!line) return yield* new NotFound({ entity: "Order line", key: String(id) });
                const name = `Order ${line.orderNo}/${line.lineNo}`;
                if (line.tripNo !== null && line.tripNo === input.tripNo) continue;
                if (line.tripNo !== null && line.tripStatus !== "planned")
                  return yield* new InvalidState({
                    entity: "Order line",
                    key: name,
                    message: `${name} is on ${tripLabel(line.tripNo)}, which has left`,
                  });
                if (input.tripNo !== null && !line.open)
                  return yield* new InvalidState({
                    entity: "Order line",
                    key: name,
                    message: `${name} has nothing left to ship`,
                  });
              }
              const moving = ids.filter((id) => byId.get(id)!.tripNo !== input.tripNo);
              if (moving.length === 0) return;
              yield* sql`
                DELETE FROM trip_order_lines WHERE sales_order_line_id IN ${sql.in(moving)}
              `.pipe(Effect.orDie);
              if (input.tripNo === null) return;
              const [last] = yield* sql<{ seq: number }>`
                SELECT coalesce(max(seq), 0)::int AS seq FROM trip_order_lines
                WHERE trip_no = ${input.tripNo}
              `.pipe(Effect.orDie);
              let seq = last?.seq ?? 0;
              for (const id of moving) {
                yield* sql`
                  INSERT INTO trip_order_lines (trip_no, sales_order_line_id, seq)
                  VALUES (${input.tripNo}, ${id}, ${++seq})
                `.pipe(Effect.orDie);
              }
              yield* touch(input.tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      /**
       * The trip with its goods: each BOL's lines with the pallets they were despatched from,
       * then each planned line with the pallets of its part to pick, its job's first, then free
       * ones, oldest first, until they cover what it still owes. Stock already at the customer
       * is not picked, as Despatch does not ship it.
       */
      const sheet = Effect.fn("TripService.sheet")(function* (tripNo: number) {
        const trip = yield* get(tripNo);
        const despatched = yield* sql`
          SELECT ts.trip_no AS "tripNo", ts.seq, dl.despatch_no AS "despatchNo",
                 sol.id AS "salesOrderLineId", sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                 p.part_no AS "partNo",
                 coalesce(nullif(sol.description, ''), p.description) AS description,
                 dl.quantity::float8 AS quantity,
                 coalesce((SELECT json_agg(json_build_object(
                             'palletId', pa.id, 'locationCode', pa.location_code,
                             'quantity', dp.quantity::float8) ORDER BY pa.id)
                           FROM despatch_pallets dp JOIN pallets pa ON pa.id = dp.pallet_id
                           WHERE dp.despatch_line_id = dl.id), '[]'::json) AS pallets
          FROM trip_stops ts
          JOIN despatch_lines dl ON dl.despatch_no = ts.despatch_no
          JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
          JOIN parts p ON p.id = dl.part_id
          WHERE ts.trip_no = ${tripNo}
          ORDER BY ts.seq, dl.id
        `.pipe(Effect.flatMap(decodeSheetItems), Effect.orDie);
        const planned = yield* sql`
          SELECT NULL::int AS "tripNo", tol.seq, NULL::int AS "despatchNo",
                 sol.id AS "salesOrderLineId", sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                 p.part_no AS "partNo",
                 coalesce(nullif(sol.description, ''), p.description) AS description,
                 (sol.quantity - sol.despatched_qty)::float8 AS quantity,
                 coalesce((SELECT json_agg(json_build_object(
                             'palletId', pa.id, 'locationCode', pa.location_code,
                             'quantity', pa.quantity::float8)
                             ORDER BY (pa.works_order_no IS NULL), pa.created_at, pa.id)
                           FROM pallets pa
                           WHERE pa.part_id = sol.part_id AND pa.quantity > 0
                             AND (pa.works_order_no IS NULL OR pa.works_order_no = w.wo_no)
                             AND NOT ${atCustomerLocation(sql, "pa")}),
                          '[]'::json) AS pallets
          FROM trip_order_lines tol
          JOIN sales_order_lines sol ON sol.id = tol.sales_order_line_id
          JOIN parts p ON p.id = sol.part_id
          LEFT JOIN works_orders w ON w.sales_order_line_id = sol.id
          WHERE tol.trip_no = ${tripNo} AND sol.status = 'open'
            AND sol.quantity > sol.despatched_qty
          ORDER BY tol.seq
        `.pipe(Effect.flatMap(decodeSheetItems), Effect.orDie);
        // What the lines before leave on each pallet: two lines of one part share its free pallets.
        const leftOn = new Map<number, number>();
        const items = [...despatched, ...planned].map(
          ({ tripNo: _t, seq: _s, ...item }): TripSheet["items"][number] => {
            if (item.despatchNo !== null) return item;
            const pick: Array<(typeof item.pallets)[number]> = [];
            let left = item.quantity;
            for (const pallet of item.pallets) {
              if (left <= 0) break;
              const quantity = leftOn.get(pallet.palletId) ?? pallet.quantity;
              if (quantity <= 0) continue;
              pick.push({ ...pallet, quantity });
              leftOn.set(pallet.palletId, quantity - left);
              left -= quantity;
            }
            return { ...item, pallets: pick };
          },
        );
        return { trip, items };
      });

      return TripService.of({
        list,
        planLines,
        sheet,
        board,
        driverTrips,
        get,
        create,
        update,
        setStops,
        addStops,
        moveStop,
        setStatus,
        setCalled,
        remove,
        plan,
        unmappedPlaces,
      });
    }),
  );
}
