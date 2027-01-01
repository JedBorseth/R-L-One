import {
  businessDate,
  COLLECTION_TRIP_LIST_LIMIT,
  type CollectionTrip,
  type CreateCollectionTripPayload,
  type CurrentUser,
  GeoPoint,
  InvalidState,
  IsoDate,
  LB_PER_KG,
  type ListCollectionTripsPayload,
  NotFound,
  type PlanCollectionsPayload,
  PrintedAddress,
  type SaveTripPickupPayload,
  type SetCollectionStatusesPayload,
  type SetTripCollectionsPayload,
  TripCollection,
  TripPickupKind,
  TripStatus,
  tripLabel,
  type UpdateCollectionTripPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { tellingLateArrivals } from "../production/lateArrivals.ts";
import { pieceMeasures } from "../production/pieceMeasures.ts";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { Sequences } from "../shared/Sequences.ts";
import { toCollectSql } from "./collectionSql.ts";
import { tripsToDrive } from "./earlierDays.ts";
import { estimatedWeight } from "./planningSql.ts";
import { STOP_DONE } from "./stopDeliveries.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { arrange, notingTripOrder, readOrder, writeOrder } from "./tripOrder.ts";

/**
 * Collection trips (docs/transport.md, "Collection trips"; OrderlineBOX PCKm031): trips of
 * kind `collection` in the same `trips` table as delivery trips, whose items are purchase
 * order lines in `trip_collections`. Also the PO lines' collection status (PCKe019).
 */

const TripRow = Schema.Struct({
  tripNo: Schema.Int,
  kind: Schema.Literals(["delivery", "collection"]),
  tripDate: IsoDate,
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  floorSpots: Schema.Int,
  stackHigh: Schema.Int,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  departAt: Schema.NullOr(Schema.String),
  notes: Schema.String,
  dispatchedAt: Schema.NullOr(Schema.Date),
  doneAt: Schema.NullOr(Schema.Date),
});
type TripRow = typeof TripRow.Type;
const decodeTrips = Schema.decodeUnknownEffect(Schema.Array(TripRow));

const CollectionRow = Schema.Struct({
  ...TripCollection.fields,
  tripNo: Schema.Int,
  pickupId: Schema.NullOr(Schema.Int),
});
const decodeCollections = Schema.decodeUnknownEffect(Schema.Array(CollectionRow));

const LineRow = Schema.Struct({
  id: Schema.Int,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  /** What is left to collect, not counting what the trip being changed collected. */
  toCollect: Schema.Number,
});
const decodeLineRows = Schema.decodeUnknownEffect(Schema.Array(LineRow));

/** A trip a PO line is on. */
const LineTripRow = Schema.Struct({
  poLineId: Schema.Int,
  tripNo: Schema.Int,
  tripStatus: TripStatus,
  collected: Schema.Boolean,
  quantity: Schema.NullOr(Schema.Number),
  pallets: Schema.NullOr(Schema.Int),
});
type LineTripRow = typeof LineTripRow.Type;
const decodeLineTrips = Schema.decodeUnknownEffect(Schema.Array(LineTripRow));

type LockedLine = typeof LineRow.Type & { readonly trips: ReadonlyArray<LineTripRow> };

const TRIP_SELECT = `
  SELECT r.trip_no AS "tripNo", r.kind, r.trip_date::text AS "tripDate", r.status,
         r.truck_code AS "truckCode", t.name AS "truckName", t.floor_spots AS "floorSpots",
         t.stack_high AS "stackHigh", r.driver_code AS "driverCode", dr.name AS "driverName",
         r.depart_at AS "departAt", r.notes,
         r.dispatched_at AS "dispatchedAt", r.done_at AS "doneAt"
  FROM trips r
  JOIN trucks t ON t.code = r.truck_code
  LEFT JOIN drivers dr ON dr.code = r.driver_code`;

/**
 * Supplier `s`'s address `sa` as a `PrintedAddress`, else the supplier's own (`sa.id` null),
 * with the supplier's name and phone where the address has none.
 */
const SUPPLIER_ADDRESS = `
  CASE WHEN sa.id IS NULL
       THEN json_build_object('name', s.name, 'lines', s.address_lines, 'city', s.city,
                              'region', s.region, 'postcode', s.postcode,
                              'country', s.country, 'phone', s.phone)
       ELSE json_build_object('name', coalesce(nullif(sa.name, ''), s.name),
                              'lines', sa.address_lines, 'city', sa.city,
                              'region', sa.region, 'postcode', sa.postcode,
                              'country', sa.country,
                              'phone', coalesce(nullif(sa.phone, ''), s.phone))
  END`;

/** What is still to come on a PO line. */
const OUTSTANDING = `(CASE WHEN l.status IN ('open', 'part_received')
                          THEN greatest(l.quantity - l.received_qty, 0) ELSE 0 END)`;

/** What trip `tc` collects of line `l` (`TripCollection.tripQty`). */
const TRIP_QTY = `coalesce(tc.collected_qty, tc.quantity,
                           nullif(${toCollectSql("tc.trip_no")}, 0), l.quantity)`;

/**
 * A PO line on a trip. It is collected from the PO's supplier address, else the supplier's
 * own. Its pallets are its pallet types' total, else set by hand, else the trip's quantity
 * over the bought item's pallet quantity, at least one; its area the same quantity times the
 * sheet area (board) or the item's blank area; its weight a roll's pounds as ordered, else
 * estimated from the sheet or blank (docs/transport.md, "Estimated weights").
 */
const COLLECTION_SELECT = `
  SELECT tc.trip_no AS "tripNo", tc.pickup_id AS "pickupId", tc.seq, l.id AS "poLineId",
         l.po_no AS "poNo", l.line_no AS "lineNo", po.supplier_code AS "supplierCode",
         s.name AS "supplierName", ${SUPPLIER_ADDRESS} AS "collectFrom",
         pt.part_no AS "partNo", l.description, l.quantity::float8 AS quantity,
         ${OUTSTANDING}::float8 AS "outstandingQty", l.received_qty::float8 AS "receivedQty",
         q.qty::float8 AS "tripQty", tc.quantity IS NOT NULL AS "tripQtySet",
         tc.collected_qty::float8 AS "collectedQty",
         l.unit_code AS "unitCode", l.due_on::text AS "dueOn",
         coalesce(sol.order_no, wsol.order_no, po.sales_order_no) AS "linkedOrderNo",
         lc.code AS "customerCode", lc.name AS "customerName",
         pl.pallets,
         (ptp.total IS NOT NULL OR tc.pallets IS NOT NULL) AS "palletsSet",
         coalesce(ptp.types, '[]'::json) AS "palletTypes",
         (CASE WHEN l.price_basis = 'per_msf' AND l.sheet_ft2 IS NOT NULL
                 THEN round(q.qty * l.sheet_ft2, 2)
               WHEN pv.blank_width_16ths > 0 AND pv.blank_length_16ths > 0
                 THEN round(q.qty * pv.blank_width_16ths * pv.blank_length_16ths / 256.0 / 144, 2)
          END)::float8 AS "areaFt2",
         (CASE WHEN pt.kind = 'roll' THEN round(q.qty)::float8
               ELSE ${estimatedWeight("q.qty", "coalesce(ptp.total_lb, pl.pallets * pm.pallet_lb)")}
          END) AS "weightLb",
         l.collection_status AS "collectionStatus",
         ARRAY(SELECT oc.trip_no FROM trip_collections oc JOIN trips otr ON otr.trip_no = oc.trip_no
               WHERE oc.purchase_order_line_id = l.id AND oc.trip_no <> tc.trip_no
               ORDER BY otr.trip_date, oc.trip_no) AS "otherTripNos"
  FROM trip_collections tc
  JOIN purchase_order_lines l ON l.id = tc.purchase_order_line_id
  JOIN purchase_orders po ON po.po_no = l.po_no
  JOIN suppliers s ON s.code = po.supplier_code
  LEFT JOIN supplier_addresses sa ON sa.id = po.supplier_address_id
  LEFT JOIN parts pt ON pt.id = l.part_id
  LEFT JOIN spec_versions pv ON pt.kind = 'finished' AND pv.id = pt.spec_version_id
  LEFT JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
  LEFT JOIN works_orders lw ON lw.wo_no = l.works_order_no
  LEFT JOIN sales_order_lines wsol ON wsol.id = job_line_id(lw.sales_order_line_id, lw.split_from_wo_no)
  LEFT JOIN sales_orders lso ON lso.order_no = coalesce(sol.order_no, wsol.order_no, po.sales_order_no)
  LEFT JOIN customers lc ON lc.code = lso.customer_code
  CROSS JOIN LATERAL (SELECT ${TRIP_QTY} AS qty) q
  LEFT JOIN LATERAL (
    SELECT sum(tp.pallets) AS total,
           sum(tp.pallets * CASE WHEN jsonb_typeof(rc.attributes -> 'weightKg') = 'number'
                                 THEN (rc.attributes ->> 'weightKg')::numeric * ${LB_PER_KG}
                                 ELSE 0 END) AS total_lb,
           json_agg(json_build_object('palletTypeCode', tp.pallet_type_code,
                                      'description', coalesce(rc.description, ''),
                                      'pallets', tp.pallets)
                    ORDER BY rc.sort_order, tp.pallet_type_code) AS types
    FROM trip_collection_pallets tp
    LEFT JOIN reference_codes rc ON rc.kind = 'pallet_type' AND rc.code = tp.pallet_type_code
    WHERE tp.trip_no = tc.trip_no AND tp.purchase_order_line_id = tc.purchase_order_line_id
    HAVING count(*) > 0
  ) ptp ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(ptp.total, tc.pallets,
                    greatest(CASE WHEN pv.pallet_qty > 0
                                  THEN ceil(q.qty / pv.pallet_qty) END, 1))::int AS pallets
  ) pl
  LEFT JOIN LATERAL (${pieceMeasures("l.part_id")}) pm ON true`;

/**
 * A stop of a delivery trip that is not a drop: a collection stop, or a quick stop
 * (docs/transport.md, "Board stops"). A collection stop's address not on the map has no
 * location: the supplier's own would send the truck to the wrong place.
 */
const PickupRow = Schema.Struct({
  pickupId: Schema.Int,
  tripNo: Schema.Int,
  seq: Schema.Int,
  kind: TripPickupKind,
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  supplierAddressId: Schema.NullOr(Schema.Int),
  collectFrom: PrintedAddress,
  location: Schema.NullOr(GeoPoint),
  description: Schema.String,
  notes: Schema.String,
  /** A quick stop's pallets; null for none (a collection stop's are its lines'). */
  quickPallets: Schema.NullOr(Schema.Int),
  doneAt: Schema.NullOr(Schema.Date),
});
const decodePickups = Schema.decodeUnknownEffect(Schema.Array(PickupRow));

/**
 * A quick stop's address as typed, one line per line, as a `PrintedAddress`; who to ask for
 * and their phone with it.
 */
export const QUICK_STOP_ADDRESS = `
  json_build_object('name', '',
                    'lines', array_remove(regexp_split_to_array(btrim(p.address), '\\s*\\n\\s*'), ''),
                    'city', '', 'region', '', 'postcode', '', 'country', '',
                    'phone', p.phone, 'contactName', p.contact)`;

const PICKUP_SELECT = `
  SELECT p.id AS "pickupId", p.trip_no AS "tripNo", p.seq, p.kind,
         p.supplier_code AS "supplierCode", s.name AS "supplierName",
         p.supplier_address_id AS "supplierAddressId",
         CASE WHEN p.kind = 'collect' THEN ${SUPPLIER_ADDRESS} ELSE ${QUICK_STOP_ADDRESS} END
           AS "collectFrom",
         CASE WHEN p.kind <> 'collect'
                THEN CASE WHEN p.latitude IS NOT NULL
                            THEN json_build_object('lat', p.latitude::float8,
                                                   'lng', p.longitude::float8) END
              WHEN sa.id IS NOT NULL AND sa.latitude IS NOT NULL
                THEN json_build_object('lat', sa.latitude::float8, 'lng', sa.longitude::float8)
              WHEN sa.id IS NULL AND s.latitude IS NOT NULL
                THEN json_build_object('lat', s.latitude::float8, 'lng', s.longitude::float8)
         END AS location,
         p.description, p.notes, p.pallets AS "quickPallets", p.done_at AS "doneAt"
  FROM trip_pickups p
  LEFT JOIN suppliers s ON s.code = p.supplier_code
  LEFT JOIN supplier_addresses sa ON sa.id = p.supplier_address_id`;

/** A stop that is not a drop, with what it collects, in the trip's order (`seq`). */
export type TripPickupRow = Omit<typeof PickupRow.Type, "tripNo"> & {
  readonly collections: ReadonlyArray<TripCollection>;
};

/** Where a stop goes on the delivery board: a lane, a day, or a trip of that day. */
export interface BoardPlace {
  readonly lane: "unscheduled" | "hold" | "pickup" | "day";
  /** The day, in the day lane. */
  readonly date: string | null;
  readonly tripNo: number | null;
}

const buildTrip = (
  { kind: _kind, ...row }: TripRow,
  collections: ReadonlyArray<TripCollection>,
): CollectionTrip => ({
  ...row,
  collections,
  suppliers: new Set(collections.map((c) => c.supplierCode)).size,
  pallets: collections.reduce((n, c) => n + c.pallets, 0),
  areaFt2: Math.round(collections.reduce((n, c) => n + (c.areaFt2 ?? 0), 0) * 100) / 100,
});

const tripState = (tripNo: number, message: string) =>
  new InvalidState({ entity: "Trip", key: tripLabel(tripNo), message });

const lineName = (l: { poNo: number; lineNo: number }) => `PO ${l.poNo}/${l.lineNo}`;

export class CollectionTripService extends Context.Service<
  CollectionTripService,
  {
    readonly list: (
      input: ListCollectionTripsPayload & PageBounds,
    ) => Effect.Effect<ReadonlyArray<CollectionTrip>>;
    /** The collection trips `driverCode` has to make on `date`, as `TripService.driverTrips`. */
    readonly driverTrips: (
      date: string,
      driverCode: string,
    ) => Effect.Effect<ReadonlyArray<CollectionTrip>>;
    readonly get: (tripNo: number) => Effect.Effect<CollectionTrip, NotFound>;
    readonly create: (
      input: CreateCollectionTripPayload,
    ) => Effect.Effect<CollectionTrip, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly update: (
      input: UpdateCollectionTripPayload,
    ) => Effect.Effect<CollectionTrip, NotFound | InvalidState | ValidationFailed>;
    readonly setCollections: (
      input: SetTripCollectionsPayload,
    ) => Effect.Effect<CollectionTrip, NotFound | InvalidState | ValidationFailed>;
    readonly setStatus: (
      tripNo: number,
      status: TripStatus,
    ) => Effect.Effect<CollectionTrip, NotFound | InvalidState, CurrentUser>;
    readonly remove: (tripNo: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly plan: (input: PlanCollectionsPayload) => Effect.Effect<void, NotFound | InvalidState>;
    readonly setStatuses: (
      input: SetCollectionStatusesPayload,
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /**
     * The driver picked up a line of the trip, all the trip was to collect or `quantity` of it
     * (or did not after all: back to ready). The line is Collected once nothing is left to
     * collect. The first pick-up puts a planned trip on the road and the last makes it done;
     * taking one back from a done trip puts it back on the road.
     */
    readonly confirm: (
      tripNo: number,
      poLineId: number,
      collected: boolean,
      quantity?: number,
    ) => Effect.Effect<CollectionTrip, NotFound | ValidationFailed, CurrentUser>;
    /** The collection stops of delivery trips, by trip, in order. */
    readonly pickupsOf: (
      tripNos: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyMap<number, ReadonlyArray<TripPickupRow>>>;
    /** Add or change a collection stop on a planned delivery trip. */
    readonly savePickup: (
      input: SaveTripPickupPayload,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
    /** Take a collection stop off a planned delivery trip. */
    readonly removePickup: (
      tripNo: number,
      pickupId: number,
    ) => Effect.Effect<void, NotFound | InvalidState>;
    /**
     * The trip is back at the plant: what it was to collect and has not recorded is collected
     * (as a collection trip's Done). Inside the caller's transaction.
     */
    readonly finishCollections: (tripNo: number, by: string) => Effect.Effect<void>;
    /**
     * PO pickups on the delivery board (docs/transport.md, "Board stops"): the lines, one stop
     * per supplier and collection address, placed in a lane, on a day or on a planned
     * delivery trip. Inside the caller's transaction.
     */
    readonly addPoPickups: (
      poLineIds: ReadonlyArray<number>,
      place: BoardPlace,
      notes: string,
      userId: string,
    ) => Effect.Effect<ReadonlyArray<number>, NotFound | InvalidState | ValidationFailed>;
    /**
     * Move a PO pickup: off its trip its lines wait on it, onto a planned delivery trip they
     * become the trip's collections at it. Inside the caller's transaction.
     */
    readonly placePickup: (
      pickupId: number,
      place: BoardPlace,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed>;
    /** Delete a PO pickup, off the board and its trip. Inside the caller's transaction. */
    readonly deletePickup: (pickupId: number) => Effect.Effect<void, NotFound | InvalidState>;
  }
>()("rl-one/transport/CollectionTripService") {
  static readonly layer = Layer.effect(
    CollectionTripService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const setup = yield* TransportSetupRepo;

      /** Collection trips only, unless `anyKind`: a delivery trip's collection stops too. */
      const tripRows = (where: Statement.Fragment, lock = false, anyKind = false) =>
        sql`
          ${sql.literal(TRIP_SELECT)}
          WHERE ${anyKind ? sql`true` : sql`r.kind = 'collection'`} AND ${where}
          ORDER BY r.trip_date, r.depart_at NULLS FIRST, r.trip_no
          ${lock ? sql`FOR UPDATE OF r` : sql``}
        `.pipe(Effect.flatMap(decodeTrips), Effect.orDie);

      const tripsWhere = Effect.fn("CollectionTripService.trips")(function* (
        where: Statement.Fragment,
        anyKind = false,
      ) {
        const rows = yield* tripRows(where, false, anyKind);
        if (rows.length === 0) return [];
        const collections = yield* sql`
          ${sql.literal(COLLECTION_SELECT)}
          WHERE tc.trip_no IN ${sql.in(rows.map((r) => r.tripNo))}
          ORDER BY tc.trip_no, tc.seq
        `.pipe(Effect.flatMap(decodeCollections), Effect.orDie);
        const byTrip = new Map<number, Array<TripCollection>>();
        for (const { tripNo, pickupId: _pickupId, ...c } of collections) {
          const list = byTrip.get(tripNo) ?? [];
          list.push(c);
          byTrip.set(tripNo, list);
        }
        return rows.map((r) => buildTrip(r, byTrip.get(r.tripNo) ?? []));
      });

      const driverTrips = (date: string, driverCode: string) =>
        tripsWhere(
          sql`r.driver_code = ${driverCode} AND ${tripsToDrive(sql, date, businessDate())}`,
        );

      const get = Effect.fn("CollectionTripService.get")(function* (
        tripNo: number,
        anyKind = false,
      ) {
        const [trip] = yield* tripsWhere(sql`r.trip_no = ${tripNo}`, anyKind);
        if (!trip)
          return yield* new NotFound({ entity: "Collection trip", key: tripLabel(tripNo) });
        return trip;
      });

      const lockTrip = Effect.fn("CollectionTripService.lockTrip")(function* (
        tripNo: number,
        anyKind = false,
      ) {
        const [row] = yield* tripRows(sql`r.trip_no = ${tripNo}`, true, anyKind);
        if (!row) return yield* new NotFound({ entity: "Collection trip", key: tripLabel(tripNo) });
        return row;
      });

      const lockPlanned = Effect.fn("CollectionTripService.lockPlanned")(function* (
        tripNo: number,
        doing: string,
        anyKind = false,
      ) {
        const row = yield* lockTrip(tripNo, anyKind);
        if (row.status !== "planned")
          return yield* tripState(tripNo, `The trip has left: put it back to planned to ${doing}`);
        return row;
      });

      const activeTruck = Effect.fn("CollectionTripService.activeTruck")(function* (code: string) {
        const truck = (yield* setup.listTrucks(true)).find((t) => t.code === code);
        if (!truck) return yield* new NotFound({ entity: "Truck", key: code });
        if (!truck.active)
          return yield* new ValidationFailed({ message: `${truck.name} is retired` });
        return truck;
      });

      const activeDriver = Effect.fn("CollectionTripService.activeDriver")(function* (
        code: string,
      ) {
        const driver = (yield* setup.listDrivers(true)).find((d) => d.code === code);
        if (!driver) return yield* new NotFound({ entity: "Driver", key: code });
        if (!driver.active)
          return yield* new ValidationFailed({ message: `${driver.name} is retired` });
        return driver;
      });

      /**
       * The lines, locked, with what is left to collect (not counting `tripNo`'s collection)
       * and the trips each is on.
       */
      const lockLines = Effect.fn("CollectionTripService.lockLines")(function* (
        tripNo: number | null,
        ids: ReadonlyArray<number>,
      ) {
        if (ids.length === 0) return new Map<number, LockedLine>();
        const lines = yield* sql`
          SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo",
                 ${sql.literal(toCollectSql(tripNo === null ? null : String(tripNo)))}::float8
                   AS "toCollect"
          FROM purchase_order_lines l
          WHERE l.id IN ${sql.in(ids)}
          ORDER BY l.id
          FOR UPDATE OF l
        `.pipe(Effect.flatMap(decodeLineRows), Effect.orDie);
        const trips = yield* sql`
          SELECT tc.purchase_order_line_id AS "poLineId", tc.trip_no AS "tripNo",
                 tr.status AS "tripStatus", tc.collected_qty IS NOT NULL AS collected,
                 tc.quantity::float8 AS quantity, tc.pallets
          FROM trip_collections tc
          JOIN trips tr ON tr.trip_no = tc.trip_no
          WHERE tc.purchase_order_line_id IN ${sql.in(ids)}
          ORDER BY tr.trip_date, tc.trip_no
        `.pipe(Effect.flatMap(decodeLineTrips), Effect.orDie);
        return new Map(
          lines.map((l) => [l.id, { ...l, trips: trips.filter((t) => t.poLineId === l.id) }]),
        );
      });

      /** A trip that has left with the line and not collected it yet: the line stays there. */
      const outOnTrip = (line: LockedLine) =>
        line.trips.find((t) => t.tripStatus !== "planned" && !t.collected);

      /**
       * Check the lines can go on `tripNo`: each exists, has something left to collect
       * (unless already on this trip), and is on no trip that has left without collecting it.
       * Inside the caller's transaction.
       */
      const checkLines = Effect.fn("CollectionTripService.checkLines")(function* (
        tripNo: number,
        ids: ReadonlyArray<number>,
      ) {
        const byId = yield* lockLines(tripNo, ids);
        for (const id of ids) {
          const line = byId.get(id);
          if (!line) return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(id) });
          if (line.trips.some((t) => t.tripNo === tripNo)) continue;
          const out = outOnTrip(line);
          if (out)
            return yield* tripState(
              tripNo,
              `${lineName(line)} is on ${tripLabel(out.tripNo)}, which has left`,
            );
          if (line.toCollect <= 0)
            return yield* tripState(tripNo, `${lineName(line)} has nothing left to collect`);
        }
        return byId;
      });

      /**
       * Collection stops `ids` left with nothing to collect go too, on a trip or waiting on the
       * delivery board. A quick stop collects nothing and stays.
       */
      const dropEmptyPickups = (ids: ReadonlyArray<number | null>) => {
        const stops = ids.filter((id): id is number => id !== null);
        return stops.length === 0
          ? Effect.void
          : sql`
              DELETE FROM trip_pickups p
              WHERE p.id IN ${sql.in(stops)} AND p.kind = 'collect'
                AND NOT EXISTS (SELECT 1 FROM trip_collections tc WHERE tc.pickup_id = p.id)
                AND NOT EXISTS (SELECT 1 FROM trip_pickup_lines pl WHERE pl.pickup_id = p.id)
            `.pipe(Effect.asVoid, Effect.orDie);
      };

      /**
       * Take lines off the planned trips (other than `tripNo`) that have not collected them,
       * and off PO pickups waiting on the delivery board, and a stop that leaves empty: a line
       * is in one place at a time.
       */
      const offPlannedTrips = (ids: ReadonlyArray<number>, tripNo: number | null) =>
        ids.length === 0
          ? Effect.void
          : Effect.gen(function* () {
              const fromTrips = yield* sql<{ pickupId: number | null }>`
                DELETE FROM trip_collections tc
                USING trips tr
                WHERE tr.trip_no = tc.trip_no AND tr.status = 'planned'
                  AND tc.collected_qty IS NULL
                  AND tc.purchase_order_line_id IN ${sql.in(ids)}
                  ${tripNo === null ? sql`` : sql`AND tc.trip_no <> ${tripNo}`}
                RETURNING tc.pickup_id AS "pickupId"
              `;
              const fromBoard = yield* sql<{ pickupId: number }>`
                DELETE FROM trip_pickup_lines WHERE purchase_order_line_id IN ${sql.in(ids)}
                RETURNING pickup_id AS "pickupId"
              `;
              yield* dropEmptyPickups(
                [...fromTrips, ...fromBoard].map((r) =>
                  r.pickupId == null ? null : Number(r.pickupId),
                ),
              );
            }).pipe(Effect.orDie);

      /** The PO lines trip `tripNo` still has to fetch. */
      const linesOn = (tripNo: number) =>
        sql<{ id: number }>`
          SELECT purchase_order_line_id AS id FROM trip_collections
          WHERE trip_no = ${tripNo} AND collected_qty IS NULL
        `.pipe(
          Effect.map((rows) => rows.map((r) => Number(r.id))),
          Effect.orDie,
        );

      const touch = (tripNo: number) =>
        sql`UPDATE trips SET updated_at = now() WHERE trip_no = ${tripNo}`.pipe(Effect.orDie);

      /** The pallet types given are active codes, each once, at most a truck's worth in all. */
      const checkPalletTypes = Effect.fn("CollectionTripService.checkPalletTypes")(function* (
        collections: SetTripCollectionsPayload["collections"],
      ) {
        const codes = new Set<string>();
        for (const c of collections) {
          const types = c.palletTypes ?? [];
          const seen = new Set<string>();
          for (const t of types) {
            if (seen.has(t.palletTypeCode))
              return yield* new ValidationFailed({
                message: `Pallet type ${t.palletTypeCode} is on PO line ${c.poLineId} twice`,
              });
            seen.add(t.palletTypeCode);
            codes.add(t.palletTypeCode);
          }
          const total = types.reduce((n, t) => n + t.pallets, 0);
          if (total > 60)
            return yield* new ValidationFailed({
              message: `PO line ${c.poLineId} has ${total} pallets; at most 60`,
            });
          if (types.length > 0 && c.pallets != null && c.pallets !== total)
            return yield* new ValidationFailed({
              message: `PO line ${c.poLineId}'s pallets (${c.pallets}) are not its pallet types' total (${total})`,
            });
        }
        if (codes.size === 0) return;
        const found = yield* sql<{ code: string }>`
          SELECT code FROM reference_codes
          WHERE kind = 'pallet_type' AND active AND code IN ${sql.in([...codes])}
        `.pipe(Effect.orDie);
        const known = new Set(found.map((r) => r.code));
        const unknown = [...codes].find((c) => !known.has(c));
        if (unknown !== undefined)
          return yield* new ValidationFailed({ message: `${unknown} is not a pallet type` });
      });

      /**
       * Replace the lines of collection trip `tripNo`, or of its collection stop `pickupId`.
       * Inside the caller's transaction.
       */
      const writeCollections = Effect.fn("CollectionTripService.writeCollections")(function* (
        tripNo: number,
        collections: SetTripCollectionsPayload["collections"],
        pickupId: number | null = null,
      ) {
        const ids = collections.map((c) => c.poLineId);
        const twice = ids.find((id, i) => ids.indexOf(id) !== i);
        if (twice !== undefined)
          return yield* new ValidationFailed({ message: `PO line ${twice} is on the trip twice` });
        yield* checkPalletTypes(collections);
        const byId = yield* checkLines(tripNo, ids);
        // A line on another stop of the trip moves here, which may leave that one empty.
        const before = yield* sql<{ pickupId: number | null }>`
          SELECT DISTINCT pickup_id AS "pickupId" FROM trip_collections
          WHERE trip_no = ${tripNo} AND pickup_id IS NOT NULL
        `.pipe(Effect.orDie);
        yield* sql`
          DELETE FROM trip_collections
          WHERE trip_no = ${tripNo}
            ${pickupId === null ? sql`` : sql`AND pickup_id = ${pickupId}`}
            ${ids.length === 0 ? sql`` : sql`AND purchase_order_line_id NOT IN ${sql.in(ids)}`}
        `.pipe(Effect.orDie);
        yield* offPlannedTrips(ids, tripNo);
        let seq = 0;
        for (const c of collections) {
          const here = byId.get(c.poLineId)!.trips.find((t) => t.tripNo === tripNo);
          const quantity = c.quantity === undefined ? (here?.quantity ?? null) : c.quantity;
          const types = c.palletTypes;
          const pallets =
            types && types.length > 0
              ? types.reduce((n, t) => n + t.pallets, 0)
              : c.pallets === undefined
                ? (here?.pallets ?? null)
                : c.pallets;
          yield* sql`
            INSERT INTO trip_collections (trip_no, purchase_order_line_id, seq, quantity, pallets,
                                          pickup_id)
            VALUES (${tripNo}, ${c.poLineId}, ${++seq}, ${quantity}, ${pallets}, ${pickupId})
            ON CONFLICT (trip_no, purchase_order_line_id)
            DO UPDATE SET seq = EXCLUDED.seq, quantity = EXCLUDED.quantity,
                          pallets = EXCLUDED.pallets, pickup_id = EXCLUDED.pickup_id
          `.pipe(Effect.orDie);
          // Pallets set by hand without types (or cleared) drop the types they had.
          if (types !== undefined || c.pallets !== undefined)
            yield* sql`
              DELETE FROM trip_collection_pallets
              WHERE trip_no = ${tripNo} AND purchase_order_line_id = ${c.poLineId}
            `.pipe(Effect.orDie);
          for (const t of types ?? [])
            yield* sql`
              INSERT INTO trip_collection_pallets
                (trip_no, purchase_order_line_id, pallet_type_code, pallets)
              VALUES (${tripNo}, ${c.poLineId}, ${t.palletTypeCode}, ${t.pallets})
            `.pipe(Effect.orDie);
        }
        yield* dropEmptyPickups(
          before.map((r) => Number(r.pickupId)).filter((id) => id !== pickupId),
        );
      });

      const list = Effect.fn("CollectionTripService.list")(function* (
        input: ListCollectionTripsPayload & PageBounds,
      ) {
        const statuses: ReadonlyArray<TripStatus> | null =
          input.status === undefined
            ? null
            : input.status === "outstanding"
              ? ["planned", "dispatched"]
              : [input.status];
        const filters = [
          sql`r.kind = 'collection'`,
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
          LIMIT ${input.limit ?? COLLECTION_TRIP_LIST_LIMIT} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.orDie);
        if (nos.length === 0) return [];
        return yield* tripsWhere(sql`r.trip_no IN ${sql.in(nos.map((n) => n.tripNo))}`);
      });

      const create = Effect.fn("CollectionTripService.create")(function* (
        input: CreateCollectionTripPayload,
      ) {
        const truck = yield* activeTruck(input.truckCode);
        if (input.driverCode) yield* activeDriver(input.driverCode);
        const driverCode =
          input.driverCode === undefined ? truck.usualDriverCode : input.driverCode;
        const createdBy = yield* actorId;
        const tripNo = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const tripNo = yield* sequences.next("trip");
              yield* sql`
                INSERT INTO trips (trip_no, kind, trip_date, truck_code, driver_code, depart_at,
                                   notes, created_by)
                VALUES (${tripNo}, 'collection', ${input.tripDate}::date, ${truck.code},
                        ${driverCode}, ${input.departAt ?? null}, ${input.notes?.trim() ?? ""},
                        ${createdBy})
              `.pipe(Effect.orDie);
              if (input.poLineIds && input.poLineIds.length > 0)
                yield* writeCollections(
                  tripNo,
                  input.poLineIds.map((poLineId) => ({ poLineId })),
                ).pipe(tellingLateArrivals(sql, input.poLineIds));
              return tripNo;
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      const update = Effect.fn("CollectionTripService.update")(function* (
        input: UpdateCollectionTripPayload,
      ) {
        if (input.truckCode !== undefined) yield* activeTruck(input.truckCode);
        if (input.driverCode) yield* activeDriver(input.driverCode);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockPlanned(input.tripNo, "change it");
              const columns = {
                ...(input.truckCode === undefined ? {} : { truck_code: input.truckCode }),
                ...(input.driverCode === undefined ? {} : { driver_code: input.driverCode }),
                ...(input.departAt === undefined ? {} : { depart_at: input.departAt }),
                ...(input.notes === undefined ? {} : { notes: input.notes.trim() }),
              };
              if (Object.keys(columns).length > 0)
                yield* sql`
                  UPDATE trips SET ${sql.update(columns)}, updated_at = now()
                  WHERE trip_no = ${input.tripNo}
                `.pipe(Effect.orDie);
              if (input.tripDate !== undefined)
                yield* sql`
                  UPDATE trips SET trip_date = ${input.tripDate}::date, updated_at = now()
                  WHERE trip_no = ${input.tripNo}
                `.pipe(Effect.orDie, tellingLateArrivals(sql, yield* linesOn(input.tripNo)));
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(input.tripNo).pipe(Effect.orDie);
      });

      const setCollections = Effect.fn("CollectionTripService.setCollections")(function* (
        input: SetTripCollectionsPayload,
      ) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockPlanned(input.tripNo, "change its collections");
              yield* writeCollections(input.tripNo, input.collections).pipe(
                notingTripOrder(sql, input.tripNo),
                // A line taken off goes back to its due date.
                tellingLateArrivals(sql, [
                  ...(yield* linesOn(input.tripNo)),
                  ...input.collections.map((c) => c.poLineId),
                ]),
              );
              yield* touch(input.tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(input.tripNo).pipe(Effect.orDie);
      });

      const MOVES: Record<TripStatus, ReadonlyArray<TripStatus>> = {
        planned: ["dispatched"],
        dispatched: ["done", "planned"],
        done: ["dispatched"],
      };

      const setStatus = Effect.fn("CollectionTripService.setStatus")(function* (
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
              if (status === "dispatched" && row.status === "planned") {
                const [n] = yield* sql<{ n: number }>`
                  SELECT count(*)::int AS n FROM trip_collections WHERE trip_no = ${tripNo}
                `.pipe(Effect.orDie);
                if (Number(n?.n ?? 0) === 0)
                  return yield* tripState(tripNo, "The trip has nothing to collect");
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
              // Back at the plant: what it fetched is collected (OrderlineBOX's Collections
              // Made). Booking it in is goods-in on each PO, as before.
              if (status === "done") yield* finishCollections(tripNo, by);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      const remove = Effect.fn("CollectionTripService.remove")(function* (tripNo: number) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* lockTrip(tripNo);
              if (row.status !== "planned")
                return yield* tripState(tripNo, "Only a planned trip can be deleted");
              yield* sql`DELETE FROM trips WHERE trip_no = ${tripNo}`.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const plan = Effect.fn("CollectionTripService.plan")(function* (
        input: PlanCollectionsPayload,
      ) {
        const ids = [...new Set(input.poLineIds)];
        yield* sql
          .withTransaction(
            tellingLateArrivals(
              sql,
              ids,
            )(
              Effect.gen(function* () {
                if (input.tripNo === null) {
                  const byId = yield* lockLines(null, ids);
                  for (const id of ids) {
                    const line = byId.get(id);
                    if (!line)
                      return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(id) });
                    const out = outOnTrip(line);
                    if (out)
                      return yield* tripState(
                        out.tripNo,
                        `${lineName(line)} is on ${tripLabel(out.tripNo)}, which has left`,
                      );
                  }
                  yield* offPlannedTrips(ids, null);
                  return;
                }
                const tripNo = input.tripNo;
                const trip = yield* lockPlanned(tripNo, "add to it", true);
                const byId = yield* checkLines(tripNo, ids);
                const moving = ids.filter(
                  (id) => !byId.get(id)!.trips.some((t) => t.tripNo === tripNo),
                );
                if (moving.length === 0) return;
                yield* offPlannedTrips(moving, tripNo);
                const [last] = yield* sql<{ seq: number }>`
                SELECT coalesce(max(seq), 0)::int AS seq FROM trip_collections
                WHERE trip_no = ${tripNo}
              `.pipe(Effect.orDie);
                let seq = last?.seq ?? 0;
                // On a delivery trip each line goes to the collection stop at its PO's supplier
                // address, a new one after the last drop when the trip has none there.
                const stopOf =
                  trip.kind === "delivery" ? pickupFinder(tripNo) : () => Effect.succeed(null);
                for (const id of moving) {
                  const pickupId = yield* stopOf(id);
                  yield* sql`
                  INSERT INTO trip_collections (trip_no, purchase_order_line_id, seq, pickup_id)
                  VALUES (${tripNo}, ${id}, ${++seq}, ${pickupId})
                `.pipe(Effect.orDie);
                }
                yield* touch(tripNo);
              }),
            ),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const setStatuses = Effect.fn("CollectionTripService.setStatuses")(function* (
        input: SetCollectionStatusesPayload,
      ) {
        const by = yield* actorId;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              for (const change of input.changes) {
                const rows = yield* sql`
                  UPDATE purchase_order_lines
                  SET collection_status = ${change.status},
                      collection_status_at = CASE WHEN collection_status = ${change.status}
                                                  THEN collection_status_at ELSE now() END,
                      collection_status_by = CASE WHEN collection_status = ${change.status}
                                                  THEN collection_status_by ELSE ${by} END
                  WHERE id = ${change.poLineId}
                  RETURNING id
                `.pipe(Effect.orDie);
                if (rows.length === 0)
                  return yield* new NotFound({
                    entity: "PurchaseOrderLine",
                    key: String(change.poLineId),
                  });
              }
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      /**
       * Lines of `tripNo` (one, or all) that have nothing left to collect are Collected on the
       * schedule. One collected in part keeps its status: the rest is still to come.
       */
      const markCollected = (tripNo: number, poLineId: number | null, by: string) =>
        sql`
          UPDATE purchase_order_lines l
          SET collection_status = 'collected', collection_status_at = now(),
              collection_status_by = ${by}
          WHERE l.id IN (SELECT purchase_order_line_id FROM trip_collections
                         WHERE trip_no = ${tripNo})
            ${poLineId === null ? sql`` : sql`AND l.id = ${poLineId}`}
            AND l.collection_status <> 'collected'
            AND ${sql.literal(toCollectSql(null))} <= 0
        `.pipe(Effect.orDie);

      /**
       * The collection stop of delivery trip `tripNo` a PO line goes to: the one at the
       * supplier address its PO is collected from, made after the last stop when there is none.
       */
      const pickupFinder = (tripNo: number) => {
        const made = new Map<string, number>();
        return Effect.fn("CollectionTripService.pickupFor")(function* (poLineId: number) {
          const [line] = yield* sql<{ supplierCode: string; addressId: number | null }>`
            SELECT po.supplier_code AS "supplierCode", po.supplier_address_id AS "addressId"
            FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
            WHERE l.id = ${poLineId}
          `.pipe(Effect.orDie);
          const key = `${line!.supplierCode}|${line!.addressId ?? ""}`;
          const known = made.get(key);
          if (known !== undefined) return known;
          const [found] = yield* sql<{ id: number }>`
            SELECT id FROM trip_pickups
            WHERE trip_no = ${tripNo} AND kind = 'collect' AND supplier_code = ${line!.supplierCode}
              AND supplier_address_id IS NOT DISTINCT FROM ${line!.addressId}
            ORDER BY seq LIMIT 1
          `.pipe(Effect.orDie);
          const id = found
            ? Number(found.id)
            : yield* insertPickup(tripNo, line!.supplierCode, line!.addressId, "", null);
          made.set(key, id);
          return id;
        });
      };

      /**
       * A new collection stop on `tripNo`, after `afterStops` delivery stops (null: after the
       * last stop of either kind). Inside the caller's transaction.
       */
      const insertPickup = Effect.fn("CollectionTripService.insertPickup")(function* (
        tripNo: number,
        supplierCode: string,
        supplierAddressId: number | null,
        notes: string,
        afterStops: number | null,
      ) {
        const order = yield* readOrder(sql, tripNo);
        const [row] = yield* sql<{ id: number }>`
          INSERT INTO trip_pickups (trip_no, seq, supplier_code, supplier_address_id, notes)
          SELECT ${tripNo}, coalesce(max(seq), 0) + 1, ${supplierCode}, ${supplierAddressId},
                 ${notes}
          FROM (SELECT seq FROM trip_stops WHERE trip_no = ${tripNo}
                UNION ALL SELECT seq FROM trip_pickups WHERE trip_no = ${tripNo}) o
          RETURNING id
        `.pipe(Effect.orDie);
        const id = Number(row!.id);
        if (afterStops !== null) {
          const stops = order.flatMap((o) => (o.kind === "stop" ? [o.despatchNo] : []));
          const placed: Array<{ pickupId: number; afterStops: number }> = [];
          let after = 0;
          for (const o of order) {
            if (o.kind === "stop") after++;
            else placed.push({ pickupId: o.pickupId, afterStops: after });
          }
          // After the stops already there, before the next drop.
          const at = placed.findIndex((p) => p.afterStops > afterStops);
          placed.splice(at < 0 ? placed.length : at, 0, { pickupId: id, afterStops });
          yield* writeOrder(sql, tripNo, arrange(order, stops, placed));
        }
        return id;
      });

      const pickupsOf = Effect.fn("CollectionTripService.pickupsOf")(function* (
        tripNos: ReadonlyArray<number>,
      ) {
        const byTrip = new Map<number, Array<TripPickupRow>>();
        if (tripNos.length === 0) return byTrip;
        const pickups = yield* sql`
          ${sql.literal(PICKUP_SELECT)}
          WHERE p.trip_no IN ${sql.in(tripNos)}
          ORDER BY p.trip_no, p.seq, p.id
        `.pipe(Effect.flatMap(decodePickups), Effect.orDie);
        if (pickups.length === 0) return byTrip;
        const lines = yield* sql`
          ${sql.literal(COLLECTION_SELECT)}
          WHERE tc.pickup_id IN ${sql.in(pickups.map((p) => p.pickupId))}
          ORDER BY tc.seq, tc.purchase_order_line_id
        `.pipe(Effect.flatMap(decodeCollections), Effect.orDie);
        for (const { tripNo, ...p } of pickups) {
          const list = byTrip.get(tripNo) ?? [];
          list.push({
            ...p,
            collections: lines
              .filter((l) => l.pickupId === p.pickupId)
              .map(({ tripNo: _t, pickupId: _p, ...c }) => c),
          });
          byTrip.set(tripNo, list);
        }
        return byTrip;
      });

      const savePickup = Effect.fn("CollectionTripService.savePickup")(function* (
        input: SaveTripPickupPayload,
      ) {
        const supplierCode = input.supplierCode;
        const addressId = input.supplierAddressId ?? null;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const trip = yield* lockPlanned(input.tripNo, "change its collection stops", true);
              if (trip.kind !== "delivery")
                return yield* tripState(
                  input.tripNo,
                  "A collection trip collects without stops: add the lines to it instead",
                );
              const [supplier] = yield* sql<{ code: string }>`
                SELECT code FROM suppliers WHERE code = ${supplierCode}
              `.pipe(Effect.orDie);
              if (!supplier) return yield* new NotFound({ entity: "Supplier", key: supplierCode });
              if (addressId !== null) {
                const [address] = yield* sql<{ id: number }>`
                  SELECT id FROM supplier_addresses
                  WHERE id = ${addressId} AND supplier_code = ${supplierCode}
                `.pipe(Effect.orDie);
                if (!address)
                  return yield* new NotFound({
                    entity: "Supplier address",
                    key: `${supplierCode} ${addressId}`,
                  });
              }
              const ids = input.collections.map((c) => c.poLineId);
              const owners = yield* sql<{
                id: number;
                poNo: number;
                lineNo: number;
                supplierCode: string;
              }>`
                SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo",
                       po.supplier_code AS "supplierCode"
                FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
                WHERE l.id IN ${sql.in(ids)}
              `.pipe(Effect.orDie);
              for (const id of ids) {
                const owner = owners.find((o) => Number(o.id) === id);
                if (!owner)
                  return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(id) });
                if (owner.supplierCode !== supplierCode)
                  return yield* new ValidationFailed({
                    message: `${lineName(owner)} is bought from ${owner.supplierCode}, not ${supplierCode}`,
                  });
              }
              let pickupId: number;
              if (input.pickupId === undefined) {
                pickupId = yield* insertPickup(
                  input.tripNo,
                  supplierCode,
                  addressId,
                  input.notes?.trim() ?? "",
                  input.afterStops ?? null,
                );
              } else {
                pickupId = input.pickupId;
                const updated = yield* sql`
                  UPDATE trip_pickups
                  SET supplier_code = ${supplierCode}, supplier_address_id = ${addressId},
                      updated_at = now()
                      ${input.notes === undefined ? sql`` : sql`, notes = ${input.notes.trim()}`}
                  WHERE id = ${pickupId} AND trip_no = ${input.tripNo} AND kind = 'collect'
                  RETURNING id
                `.pipe(Effect.orDie);
                if (updated.length === 0)
                  return yield* new NotFound({
                    entity: "Collection stop",
                    key: `${tripLabel(input.tripNo)} ${pickupId}`,
                  });
                const [collected] = yield* sql<{ n: number }>`
                  SELECT count(*)::int AS n FROM trip_collections
                  WHERE pickup_id = ${pickupId} AND collected_qty IS NOT NULL
                    AND purchase_order_line_id NOT IN ${sql.in(ids)}
                `.pipe(Effect.orDie);
                if (Number(collected?.n ?? 0) > 0)
                  return yield* tripState(
                    input.tripNo,
                    "A line collected at this stop can't come off it",
                  );
              }
              yield* writeCollections(input.tripNo, input.collections, pickupId);
              yield* touch(input.tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const removePickup = Effect.fn("CollectionTripService.removePickup")(function* (
        tripNo: number,
        pickupId: number,
      ) {
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockPlanned(tripNo, "change its collection stops", true);
              const [pickup] = yield* sql<{ collected: number; kind: string; tripDate: string }>`
                SELECT (SELECT count(*) FROM trip_collections tc
                        WHERE tc.pickup_id = p.id AND tc.collected_qty IS NOT NULL)::int
                         AS collected,
                       p.kind, tr.trip_date::text AS "tripDate"
                FROM trip_pickups p JOIN trips tr ON tr.trip_no = p.trip_no
                WHERE p.id = ${pickupId} AND p.trip_no = ${tripNo}
              `.pipe(Effect.orDie);
              if (!pickup)
                return yield* new NotFound({
                  entity: "Collection stop",
                  key: `${tripLabel(tripNo)} ${pickupId}`,
                });
              if (Number(pickup.collected) > 0)
                return yield* tripState(tripNo, "Lines were collected at this stop, so it stays");
              // A quick stop comes off the trip and waits on its day on the delivery board.
              if (pickup.kind !== "collect")
                yield* sql`
                  UPDATE trip_pickups
                  SET trip_no = NULL, seq = NULL, lane = 'day', plan_date = ${pickup.tripDate}::date,
                      updated_at = now()
                  WHERE id = ${pickupId}
                `.pipe(Effect.orDie);
              else yield* sql`DELETE FROM trip_pickups WHERE id = ${pickupId}`.pipe(Effect.orDie);
              yield* touch(tripNo);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
      });

      const finishCollections = (tripNo: number, by: string) =>
        sql`
          UPDATE trip_collections tc
          SET collected_qty = ${sql.literal(TRIP_QTY)}
          FROM purchase_order_lines l
          WHERE l.id = tc.purchase_order_line_id AND tc.trip_no = ${tripNo}
            AND tc.collected_qty IS NULL
        `.pipe(Effect.orDie, Effect.andThen(markCollected(tripNo, null, by)));

      const confirm = Effect.fn("CollectionTripService.confirm")(function* (
        tripNo: number,
        poLineId: number,
        collected: boolean,
        quantity?: number,
      ) {
        const by = yield* actorId;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockTrip(tripNo, true);
              yield* lockLines(tripNo, [poLineId]);
              if (collected && quantity !== undefined) {
                // What the trip was to collect, whatever has been marked collected already.
                const [line] = yield* sql<{ qty: number }>`
                  SELECT coalesce(tc.quantity,
                                  nullif(${sql.literal(toCollectSql("tc.trip_no"))}, 0),
                                  l.quantity)::float8 AS qty
                  FROM trip_collections tc
                  JOIN purchase_order_lines l ON l.id = tc.purchase_order_line_id
                  WHERE tc.trip_no = ${tripNo} AND tc.purchase_order_line_id = ${poLineId}
                `.pipe(Effect.orDie);
                if (line && quantity > line.qty)
                  return yield* new ValidationFailed({
                    message: `Only ${line.qty} is to be collected on this trip, not ${quantity}`,
                  });
              }
              const rows = collected
                ? yield* sql`
                    UPDATE trip_collections tc
                    SET collected_qty = coalesce(${quantity ?? null}::numeric, tc.collected_qty,
                                                 ${sql.literal(TRIP_QTY)})
                    FROM purchase_order_lines l
                    WHERE l.id = tc.purchase_order_line_id
                      AND tc.trip_no = ${tripNo} AND tc.purchase_order_line_id = ${poLineId}
                    RETURNING tc.trip_no
                  `.pipe(Effect.orDie)
                : yield* sql`
                    UPDATE trip_collections SET collected_qty = NULL
                    WHERE trip_no = ${tripNo} AND purchase_order_line_id = ${poLineId}
                    RETURNING trip_no
                  `.pipe(Effect.orDie);
              if (rows.length === 0)
                return yield* new NotFound({
                  entity: "Collection",
                  key: `${tripLabel(tripNo)} PO line ${poLineId}`,
                });
              if (collected) yield* markCollected(tripNo, poLineId, by);
              else
                yield* sql`
                  UPDATE purchase_order_lines
                  SET collection_status = 'ready', collection_status_at = now(),
                      collection_status_by = ${by}
                  WHERE id = ${poLineId} AND collection_status = 'collected'
                `.pipe(Effect.orDie);
              // On a delivery trip its drops must be delivered (and quick stops done) too.
              const [left] = yield* sql<{ n: number }>`
                SELECT ((SELECT count(*) FROM trip_collections
                         WHERE trip_no = ${tripNo} AND collected_qty IS NULL)
                        + (SELECT count(*) FROM trip_stops ts
                           WHERE ts.trip_no = ${tripNo} AND NOT ${sql.literal(STOP_DONE)})
                        + (SELECT count(*) FROM trip_pickups
                           WHERE trip_no = ${tripNo} AND kind <> 'collect'
                             AND done_at IS NULL))::int AS n
              `.pipe(Effect.orDie);
              const allCollected = Number(left?.n ?? 0) === 0;
              yield* sql`
                UPDATE trips
                SET status = CASE WHEN ${allCollected} THEN 'done' ELSE 'dispatched' END,
                    dispatched_at = coalesce(dispatched_at, now()),
                    done_at = CASE WHEN ${allCollected} THEN coalesce(done_at, now()) END,
                    updated_at = now()
                WHERE trip_no = ${tripNo}
              `.pipe(Effect.orDie);
            }),
          )
          .pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)));
        return yield* get(tripNo, true).pipe(Effect.orDie);
      });

      /** The pickup, locked. */
      const lockPickup = Effect.fn("CollectionTripService.lockPickup")(function* (
        pickupId: number,
      ) {
        const [row] = yield* sql<{ kind: string; tripNo: number | null }>`
          SELECT kind, trip_no AS "tripNo" FROM trip_pickups WHERE id = ${pickupId} FOR UPDATE
        `.pipe(Effect.orDie);
        if (row?.kind !== "collect")
          return yield* new NotFound({ entity: "PO pickup", key: String(pickupId) });
        return { tripNo: row.tripNo === null ? null : Number(row.tripNo) };
      });

      /** Lines were collected at the stop: it stays on its trip. */
      const refuseCollected = Effect.fn("CollectionTripService.refuseCollected")(function* (
        tripNo: number,
        pickupId: number,
      ) {
        const [collected] = yield* sql<{ n: number }>`
          SELECT count(*)::int AS n FROM trip_collections
          WHERE pickup_id = ${pickupId} AND collected_qty IS NOT NULL
        `.pipe(Effect.orDie);
        if (Number(collected?.n ?? 0) > 0)
          return yield* tripState(tripNo, "Lines were collected at this stop, so it stays");
      });

      const placePickup = Effect.fn("CollectionTripService.placePickup")(function* (
        pickupId: number,
        place: BoardPlace,
      ) {
        const { tripNo: from } = yield* lockPickup(pickupId);
        const to = place.tripNo;
        if (from !== null && from !== to) {
          yield* lockPlanned(from, "move its stops", true);
          yield* refuseCollected(from, pickupId);
          // Its lines wait on the stop again, in their order.
          yield* sql`
            INSERT INTO trip_pickup_lines (pickup_id, purchase_order_line_id, seq)
            SELECT ${pickupId}, purchase_order_line_id,
                   row_number() OVER (ORDER BY seq, purchase_order_line_id)
            FROM trip_collections WHERE pickup_id = ${pickupId}
            ON CONFLICT DO NOTHING
          `.pipe(Effect.orDie);
          yield* sql`DELETE FROM trip_collections WHERE pickup_id = ${pickupId}`.pipe(Effect.orDie);
          yield* sql`
            UPDATE trip_pickups SET trip_no = NULL, seq = NULL WHERE id = ${pickupId}
          `.pipe(Effect.orDie);
          yield* touch(from);
        }
        if (to !== null && from !== to) {
          const trip = yield* lockPlanned(to, "add to it", true);
          if (trip.kind !== "delivery")
            return yield* new NotFound({ entity: "Trip", key: tripLabel(to) });
          const waiting = yield* sql<{ id: number }>`
            SELECT purchase_order_line_id AS id FROM trip_pickup_lines
            WHERE pickup_id = ${pickupId} ORDER BY seq, purchase_order_line_id
          `.pipe(Effect.orDie);
          const ids = waiting.map((w) => Number(w.id));
          // Lines received or collected in full since have nothing left to fetch.
          const byId = yield* lockLines(to, ids);
          const keep = ids.filter((id) => (byId.get(id)?.toCollect ?? 0) > 0);
          if (keep.length === 0)
            return yield* tripState(to, "Nothing is left to collect at this PO pickup");
          yield* sql`
            UPDATE trip_pickups p
            SET trip_no = ${to},
                seq = (SELECT coalesce(max(seq), 0) + 1
                       FROM (SELECT seq FROM trip_stops WHERE trip_no = ${to}
                             UNION ALL SELECT seq FROM trip_pickups WHERE trip_no = ${to}) o)
            WHERE p.id = ${pickupId}
          `.pipe(Effect.orDie);
          yield* sql`DELETE FROM trip_pickup_lines WHERE pickup_id = ${pickupId}`.pipe(
            Effect.orDie,
          );
          yield* writeCollections(
            to,
            keep.map((poLineId) => ({ poLineId })),
            pickupId,
          );
          yield* touch(to);
        }
        yield* sql`
          UPDATE trip_pickups
          SET lane = ${place.lane}, plan_date = ${place.date}, updated_at = now()
          WHERE id = ${pickupId}
        `.pipe(Effect.orDie);
      });

      const addPoPickups = Effect.fn("CollectionTripService.addPoPickups")(function* (
        poLineIds: ReadonlyArray<number>,
        place: BoardPlace,
        notes: string,
        userId: string,
      ) {
        const ids = [...new Set(poLineIds)];
        const byId = yield* lockLines(null, ids);
        for (const id of ids) {
          const line = byId.get(id);
          if (!line) return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(id) });
          const out = outOnTrip(line);
          if (out)
            return yield* tripState(
              out.tripNo,
              `${lineName(line)} is on ${tripLabel(out.tripNo)}, which has left`,
            );
          if (line.toCollect <= 0)
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: lineName(line),
              message: `${lineName(line)} has nothing left to collect`,
            });
        }
        const owners = yield* sql<{ id: number; supplierCode: string; addressId: number | null }>`
          SELECT l.id, po.supplier_code AS "supplierCode", po.supplier_address_id AS "addressId"
          FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
          WHERE l.id IN ${sql.in(ids)}
        `.pipe(Effect.orDie);
        // Off the planned trips and other PO pickups they were on: a line is in one place.
        yield* offPlannedTrips(ids, null);
        const groups = new Map<
          string,
          { supplierCode: string; addressId: number | null; ids: Array<number> }
        >();
        for (const id of ids) {
          const owner = owners.find((o) => Number(o.id) === id)!;
          const key = `${owner.supplierCode}|${owner.addressId ?? ""}`;
          const group = groups.get(key) ?? {
            supplierCode: owner.supplierCode,
            addressId: owner.addressId === null ? null : Number(owner.addressId),
            ids: [],
          };
          group.ids.push(id);
          groups.set(key, group);
        }
        // Made waiting on the day (a trip's day) first, then put on the trip.
        const waitAt: BoardPlace = place.tripNo === null ? place : { ...place, tripNo: null };
        const made: Array<number> = [];
        for (const group of groups.values()) {
          const [row] = yield* sql<{ id: number }>`
            INSERT INTO trip_pickups (kind, supplier_code, supplier_address_id, notes, lane,
                                      plan_date, created_by)
            VALUES ('collect', ${group.supplierCode}, ${group.addressId}, ${notes},
                    ${waitAt.lane}, ${waitAt.date}, ${userId})
            RETURNING id
          `.pipe(Effect.orDie);
          const pickupId = Number(row!.id);
          let seq = 0;
          for (const id of group.ids)
            yield* sql`
              INSERT INTO trip_pickup_lines (pickup_id, purchase_order_line_id, seq)
              VALUES (${pickupId}, ${id}, ${++seq})
            `.pipe(Effect.orDie);
          if (place.tripNo !== null) yield* placePickup(pickupId, place);
          made.push(pickupId);
        }
        return made;
      });

      const deletePickup = Effect.fn("CollectionTripService.deletePickup")(function* (
        pickupId: number,
      ) {
        const { tripNo } = yield* lockPickup(pickupId);
        if (tripNo !== null) {
          yield* lockPlanned(tripNo, "change its stops", true);
          yield* refuseCollected(tripNo, pickupId);
          yield* touch(tripNo);
        }
        yield* sql`DELETE FROM trip_pickups WHERE id = ${pickupId}`.pipe(Effect.orDie);
      });

      return CollectionTripService.of({
        driverTrips,
        addPoPickups,
        placePickup,
        deletePickup,
        pickupsOf,
        savePickup,
        removePickup,
        finishCollections,
        confirm,
        list,
        get,
        create,
        update,
        setCollections,
        setStatus,
        remove,
        plan,
        setStatuses,
      });
    }),
  );
}
