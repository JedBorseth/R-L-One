import {
  businessDate,
  COLLECTION_TRIP_LIST_LIMIT,
  type CollectionTrip,
  type CreateCollectionTripPayload,
  GeoPoint,
  LB_PER_KG,
  type ListCollectionTripsPayload,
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
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs } from "../shared/rows.ts";
import { Sequences } from "../shared/Sequences.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { toCollectSql } from "./collectionSql.ts";
import { tripsToDrive } from "./earlierDays.ts";
import { addressPin, estimatedWeight, pin, printedAddress } from "./planningSql.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";
import { arrange, nextSeq, notingTripOrder, readOrder, writeOrder } from "./tripOrder.ts";
import {
  checkMove,
  insertTrip,
  listedTripNos,
  lockPlanned,
  lockTrip,
  noTrip,
  settleTrip,
  type TripKind,
  touchTrip,
  tripRows,
  tripState,
  updateTripHead,
  writeStatus,
} from "./tripRows.ts";

/**
 * Collection trips (docs/transport.md, "Collection trips"; OrderlineBOX PCKm031): trips of
 * kind `collection` in the same `trips` table as delivery trips, whose items are purchase
 * order lines in `trip_collections`. Also the PO lines' collection status (PCKe019).
 */

const CollectionRow = Schema.Struct({
  ...TripCollection.fields,
  tripNo: Schema.Int,
  pickupId: Schema.NullOr(Schema.Int),
});
const toCollection = ({
  tripNo: _t,
  pickupId: _p,
  ...collection
}: typeof CollectionRow.Type): TripCollection => collection;

const LineRow = Schema.Struct({
  id: Schema.Int,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  /** What is left to collect, not counting what the trip being changed collected. */
  toCollect: Schema.Number,
});

/** A trip a PO line is on. */
const LineTripRow = Schema.Struct({
  poLineId: Schema.Int,
  tripNo: Schema.Int,
  tripStatus: TripStatus,
  collected: Schema.Boolean,
  quantity: Schema.NullOr(Schema.Number),
  pallets: Schema.NullOr(Schema.Int),
});

type LockedLine = typeof LineRow.Type & {
  readonly trips: ReadonlyArray<typeof LineTripRow.Type>;
};

/** Where supplier `s`'s goods are collected: the PO's supplier address `sa`, else its own. */
const SUPPLIER_ADDRESS = printedAddress("sa", "s");

/** What is still to come on a PO line. */
const OUTSTANDING = `(CASE WHEN l.status IN ('open', 'part_received')
                          THEN greatest(l.quantity - l.received_qty, 0) ELSE 0 END)`;

/** What trip `tc` collects of line `l` (`TripCollection.tripQty`). */
const TRIP_QTY = `coalesce(tc.collected_qty, tc.quantity,
                           nullif(${toCollectSql("tc.trip_no")}, 0), l.quantity)`;

/**
 * A PO line on a trip. Its pallets are its pallet types' total, else set by hand, else the trip's
 * quantity over the bought item's pallet quantity, at least one; its area the same quantity times
 * the sheet area (board) or the item's blank area; its weight a roll's pounds as ordered, else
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
 * (docs/transport.md, "Board stops").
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

/**
 * A quick stop's address as typed, one line per line, as a `PrintedAddress`; who to ask for
 * and their phone with it.
 */
const QUICK_STOP_ADDRESS = `
  json_build_object('name', '',
                    'lines', array_remove(regexp_split_to_array(btrim(p.address), '\\s*\\n\\s*'), ''),
                    'city', '', 'region', '', 'postcode', '', 'country', '',
                    'phone', p.phone, 'contactName', p.contact)`;

/** Stop `p`'s place on the map: a quick stop's own, a collection stop's as its address's. */
export const PICKUP_LOCATION = `
  CASE WHEN p.kind = 'collect' THEN ${addressPin("sa", "s")}
       WHEN p.latitude IS NOT NULL THEN ${pin("p")} END`;

const PICKUP_SELECT = `
  SELECT p.id AS "pickupId", p.trip_no AS "tripNo", p.seq, p.kind,
         p.supplier_code AS "supplierCode", s.name AS "supplierName",
         p.supplier_address_id AS "supplierAddressId",
         CASE WHEN p.kind = 'collect' THEN ${SUPPLIER_ADDRESS} ELSE ${QUICK_STOP_ADDRESS} END
           AS "collectFrom",
         ${PICKUP_LOCATION} AS location,
         p.description, p.notes, p.pallets AS "quickPallets", p.done_at AS "doneAt"
  FROM trip_pickups p
  LEFT JOIN suppliers s ON s.code = p.supplier_code
  LEFT JOIN supplier_addresses sa ON sa.id = p.supplier_address_id`;

/** A stop that is not a drop, with what it collects, in the trip's order (`seq`). */
export type TripPickupRow = typeof PickupRow.Type & {
  readonly collections: ReadonlyArray<TripCollection>;
};

/** Where a PO line is collected: its supplier, at the address given or else their own. */
interface Source {
  readonly supplierCode: string;
  readonly addressId: number | null;
}

const COLLECTED_HERE = "Lines were collected at this stop, so it stays";

/** Where a stop goes on the delivery board: a lane, a day, or a trip of that day. */
export interface BoardPlace {
  readonly lane: "unscheduled" | "hold" | "pickup" | "day";
  /** The day, in the day lane. */
  readonly date: string | null;
  readonly tripNo: number | null;
}

const lineName = (l: { poNo: number; lineNo: number }) => `PO ${l.poNo}/${l.lineNo}`;

export class CollectionTripService extends Context.Service<CollectionTripService>()(
  "rl-one/transport/CollectionTripService",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const setup = yield* TransportSetupRepo;

      const tripsWhere = Effect.fn("CollectionTripService.trips")(function* (
        where: Statement.Fragment,
        kind: TripKind = "collection",
      ) {
        const trips = yield* tripRows(sql, kind, where);
        if (trips.length === 0) return [];
        const lines = yield* sql`
          ${sql.literal(COLLECTION_SELECT)}
          WHERE tc.trip_no IN ${sql.in(trips.map((t) => t.tripNo))}
          ORDER BY tc.trip_no, tc.seq
        `.pipe(rowsAs(CollectionRow));
        return trips.map(
          ({
            kind: _k,
            tailLift: _t,
            shortVehicle: _s,
            maxWeightLb: _m,
            ...trip
          }): CollectionTrip => {
            const collections = lines.filter((l) => l.tripNo === trip.tripNo).map(toCollection);
            return {
              ...trip,
              collections,
              suppliers: new Set(collections.map((c) => c.supplierCode)).size,
              pallets: collections.reduce((n, c) => n + c.pallets, 0),
              areaFt2:
                Math.round(collections.reduce((n, c) => n + (c.areaFt2 ?? 0), 0) * 100) / 100,
            };
          },
        );
      });

      /** The collection trips `driverCode` has to make on `date`, as `TripService.driverTrips`. */
      const driverTrips = (date: string, driverCode: string) =>
        tripsWhere(
          sql`r.driver_code = ${driverCode} AND ${tripsToDrive(sql, date, businessDate())}`,
        );

      const get = Effect.fn("CollectionTripService.get")(function* (
        tripNo: number,
        kind: TripKind = "collection",
      ) {
        const [trip] = yield* tripsWhere(sql`r.trip_no = ${tripNo}`, kind);
        return trip ?? (yield* noTrip(kind, tripNo));
      });

      /** `change` and all it writes, then the trip as it is now. */
      const saving =
        (tripNo: number, kind: TripKind = "collection") =>
        <E, R>(change: Effect.Effect<unknown, E, R>) =>
          change.pipe(atomic(sql), Effect.andThen(get(tripNo, kind).pipe(Effect.orDie)));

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
        `.pipe(rowsAs(LineRow));
        const trips = yield* sql`
          SELECT tc.purchase_order_line_id AS "poLineId", tc.trip_no AS "tripNo",
                 tr.status AS "tripStatus", tc.collected_qty IS NOT NULL AS collected,
                 tc.quantity::float8 AS quantity, tc.pallets
          FROM trip_collections tc
          JOIN trips tr ON tr.trip_no = tc.trip_no
          WHERE tc.purchase_order_line_id IN ${sql.in(ids)}
          ORDER BY tr.trip_date, tc.trip_no
        `.pipe(rowsAs(LineTripRow));
        return new Map(
          lines.map((l) => [l.id, { ...l, trips: trips.filter((t) => t.poLineId === l.id) }]),
        );
      });

      /**
       * Check the lines can go on `tripNo` (null: on a stop waiting on the delivery board, or off
       * their trips): each exists, is on no trip that has left without collecting it, and, when it
       * is `toFetch`, has something left to collect, unless it is on `tripNo` already.
       */
      const checkLines = Effect.fn("CollectionTripService.checkLines")(function* (
        tripNo: number | null,
        ids: ReadonlyArray<number>,
        toFetch = true,
      ) {
        const byId = yield* lockLines(tripNo, ids);
        for (const id of ids) {
          const line = byId.get(id);
          if (!line) return yield* notFound("PurchaseOrderLine", id);
          if (line.trips.some((t) => t.tripNo === tripNo)) continue;
          const name = lineName(line);
          const out = line.trips.find((t) => t.tripStatus !== "planned" && !t.collected);
          if (out)
            return yield* tripState(
              tripNo ?? out.tripNo,
              `${name} is on ${tripLabel(out.tripNo)}, which has left`,
            );
          if (toFetch && line.toCollect <= 0) {
            const why = `${name} has nothing left to collect`;
            return yield* tripNo === null
              ? invalidState("PurchaseOrderLine", name, why)
              : tripState(tripNo, why);
          }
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
            `;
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
              yield* dropEmptyPickups([...fromTrips, ...fromBoard].map((r) => r.pickupId));
            });

      /** The PO lines trip `tripNo` still has to fetch. */
      const linesOn = (tripNo: number) =>
        sql<{ id: number }>`
          SELECT purchase_order_line_id AS id FROM trip_collections
          WHERE trip_no = ${tripNo} AND collected_qty IS NULL
        `.pipe(Effect.map((rows) => rows.map((r) => r.id)));

      /** The pallet types given are active codes, each once, at most a truck's worth in all. */
      const checkPalletTypes = Effect.fn("CollectionTripService.checkPalletTypes")(function* (
        collections: SetTripCollectionsPayload["collections"],
      ) {
        const codes = new Set<string>();
        for (const c of collections) {
          const types = c.palletTypes ?? [];
          for (const [i, { palletTypeCode: code }] of types.entries()) {
            if (types.findIndex((t) => t.palletTypeCode === code) !== i)
              return yield* invalid(`Pallet type ${code} is on PO line ${c.poLineId} twice`);
            codes.add(code);
          }
          const total = types.reduce((n, t) => n + t.pallets, 0);
          if (total > 60)
            return yield* invalid(`PO line ${c.poLineId} has ${total} pallets; at most 60`);
          if (types.length > 0 && c.pallets != null && c.pallets !== total)
            return yield* invalid(
              `PO line ${c.poLineId}'s pallets (${c.pallets}) are not its pallet types' total (${total})`,
            );
        }
        if (codes.size === 0) return;
        const found = yield* sql<{ code: string }>`
          SELECT code FROM reference_codes
          WHERE kind = 'pallet_type' AND active AND code IN ${sql.in([...codes])}
        `;
        const unknown = [...codes].find((code) => !found.some((r) => r.code === code));
        if (unknown !== undefined) return yield* invalid(`${unknown} is not a pallet type`);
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
        if (twice !== undefined) return yield* invalid(`PO line ${twice} is on the trip twice`);
        yield* checkPalletTypes(collections);
        const byId = yield* checkLines(tripNo, ids);
        // A line on another stop of the trip moves here, which may leave that one empty.
        const before = yield* sql<{ pickupId: number | null }>`
          SELECT DISTINCT pickup_id AS "pickupId" FROM trip_collections
          WHERE trip_no = ${tripNo} AND pickup_id IS NOT NULL
        `;
        yield* sql`
          DELETE FROM trip_collections
          WHERE trip_no = ${tripNo}
            ${pickupId === null ? sql`` : sql`AND pickup_id = ${pickupId}`}
            ${ids.length === 0 ? sql`` : sql`AND purchase_order_line_id NOT IN ${sql.in(ids)}`}
        `;
        yield* offPlannedTrips(ids, tripNo);
        for (const [i, c] of collections.entries()) {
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
            VALUES (${tripNo}, ${c.poLineId}, ${i + 1}, ${quantity}, ${pallets}, ${pickupId})
            ON CONFLICT (trip_no, purchase_order_line_id)
            DO UPDATE SET seq = EXCLUDED.seq, quantity = EXCLUDED.quantity,
                          pallets = EXCLUDED.pallets, pickup_id = EXCLUDED.pickup_id
          `;
          // Pallets set by hand without types (or cleared) drop the types they had.
          if (types !== undefined || c.pallets !== undefined)
            yield* sql`
              DELETE FROM trip_collection_pallets
              WHERE trip_no = ${tripNo} AND purchase_order_line_id = ${c.poLineId}
            `;
          for (const t of types ?? [])
            yield* sql`
              INSERT INTO trip_collection_pallets
                (trip_no, purchase_order_line_id, pallet_type_code, pallets)
              VALUES (${tripNo}, ${c.poLineId}, ${t.palletTypeCode}, ${t.pallets})
            `;
        }
        yield* dropEmptyPickups(before.map((r) => r.pickupId).filter((id) => id !== pickupId));
      });

      const list = Effect.fn("CollectionTripService.list")(function* (
        input: ListCollectionTripsPayload & PageBounds,
      ) {
        const nos = yield* listedTripNos(sql, "collection", input, COLLECTION_TRIP_LIST_LIMIT);
        return nos.length === 0 ? [] : yield* tripsWhere(sql`r.trip_no IN ${sql.in(nos)}`);
      });

      const create = Effect.fn("CollectionTripService.create")(function* (
        input: CreateCollectionTripPayload,
      ) {
        const truck = yield* setup.activeTruck(input.truckCode);
        if (input.driverCode) yield* setup.activeDriver(input.driverCode);
        const tripNo = yield* Effect.gen(function* () {
          const tripNo = yield* insertTrip(sql, sequences, "collection", truck, input);
          if (input.poLineIds && input.poLineIds.length > 0)
            yield* writeCollections(
              tripNo,
              input.poLineIds.map((poLineId) => ({ poLineId })),
            ).pipe(tellingLateArrivals(sql, input.poLineIds));
          return tripNo;
        }).pipe(atomic(sql));
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      const update = Effect.fn("CollectionTripService.update")(function* (
        input: UpdateCollectionTripPayload,
      ) {
        const { tripNo, tripDate } = input;
        if (input.truckCode !== undefined) yield* setup.activeTruck(input.truckCode);
        if (input.driverCode) yield* setup.activeDriver(input.driverCode);
        return yield* Effect.gen(function* () {
          yield* lockPlanned(sql, "collection", tripNo, "change it");
          yield* updateTripHead(sql, input);
          if (tripDate !== undefined)
            yield* sql`
              UPDATE trips SET trip_date = ${tripDate}::date, updated_at = now()
              WHERE trip_no = ${tripNo}
            `.pipe(tellingLateArrivals(sql, yield* linesOn(tripNo)));
        }).pipe(saving(tripNo));
      });

      const setCollections = ({ tripNo, collections }: SetTripCollectionsPayload) =>
        Effect.gen(function* () {
          yield* lockPlanned(sql, "collection", tripNo, "change its collections");
          yield* writeCollections(tripNo, collections).pipe(
            notingTripOrder(sql, tripNo),
            // A line taken off goes back to its due date.
            tellingLateArrivals(sql, [
              ...(yield* linesOn(tripNo)),
              ...collections.map((c) => c.poLineId),
            ]),
          );
          yield* touchTrip(sql, tripNo);
        }).pipe(saving(tripNo), Effect.withSpan("CollectionTripService.setCollections"));

      const setStatus = (tripNo: number, status: TripStatus) =>
        Effect.gen(function* () {
          const row = yield* lockTrip(sql, "collection", tripNo);
          if (row.status === status) return;
          yield* checkMove(row, status);
          if (status === "dispatched" && row.status === "planned") {
            const some = yield* sql`
              SELECT 1 FROM trip_collections WHERE trip_no = ${tripNo} LIMIT 1
            `;
            if (some.length === 0)
              return yield* tripState(tripNo, "The trip has nothing to collect");
          }
          yield* writeStatus(sql, row, status);
          // Back at the plant: what it fetched is collected (OrderlineBOX's Collections Made).
          // Booking it in is goods-in on each PO.
          if (status === "done") yield* finishCollections(tripNo, yield* actorId);
        }).pipe(saving(tripNo), Effect.withSpan("CollectionTripService.setStatus"));

      const remove = Effect.fn("CollectionTripService.remove")(function* (tripNo: number) {
        const row = yield* lockTrip(sql, "collection", tripNo);
        if (row.status !== "planned")
          return yield* tripState(tripNo, "Only a planned trip can be deleted");
        yield* sql`DELETE FROM trips WHERE trip_no = ${tripNo}`;
      }, atomic(sql));

      /** Who each PO line is bought from, and the address of theirs (null: their own) it is at. */
      const sourcesOf = (ids: ReadonlyArray<number>) =>
        sql<typeof LineRow.Type & { supplierCode: string; addressId: number | null }>`
          SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo",
                 po.supplier_code AS "supplierCode", po.supplier_address_id AS "addressId"
          FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
          WHERE l.id IN ${sql.in(ids)}
        `;

      /** The PO lines `ids` by where they are collected, in the order given: a stop each. */
      const bySource = Effect.fn("CollectionTripService.bySource")(function* (
        ids: ReadonlyArray<number>,
      ) {
        const sources = yield* sourcesOf(ids);
        const stops = new Map<string, Source & { readonly ids: Array<number> }>();
        for (const id of ids) {
          const { supplierCode, addressId } = sources.find((s) => s.id === id)!;
          const key = `${supplierCode}|${addressId ?? ""}`;
          const stop = stops.get(key) ?? { supplierCode, addressId, ids: [] };
          stop.ids.push(id);
          stops.set(key, stop);
        }
        return [...stops.values()];
      });

      const plan = (input: PlanCollectionsPayload) => {
        const ids = [...new Set(input.poLineIds)];
        return Effect.gen(function* () {
          const { tripNo } = input;
          if (tripNo === null) {
            yield* checkLines(null, ids, false);
            return yield* offPlannedTrips(ids, null);
          }
          const trip = yield* lockPlanned(sql, "any", tripNo, "add to it");
          const byId = yield* checkLines(tripNo, ids);
          const moving = ids.filter((id) => !byId.get(id)!.trips.some((t) => t.tripNo === tripNo));
          if (moving.length === 0) return;
          yield* offPlannedTrips(moving, tripNo);
          // On a delivery trip each line goes to the collection stop at its PO's supplier address,
          // a new one after the last stop when the trip has none there.
          const stopOf = new Map<number, number>();
          if (trip.kind === "delivery")
            for (const source of yield* bySource(moving)) {
              const [found] = yield* sql<{ id: number }>`
                SELECT id FROM trip_pickups
                WHERE trip_no = ${tripNo} AND kind = 'collect'
                  AND supplier_code = ${source.supplierCode}
                  AND supplier_address_id IS NOT DISTINCT FROM ${source.addressId}
                ORDER BY seq LIMIT 1
              `;
              const stop = found?.id ?? (yield* insertPickup(tripNo, source, "", null));
              for (const id of source.ids) stopOf.set(id, stop);
            }
          yield* sql`
            INSERT INTO trip_collections (trip_no, purchase_order_line_id, seq, pickup_id)
            SELECT ${tripNo}, m.id,
                   m.n + (SELECT coalesce(max(seq), 0) FROM trip_collections
                          WHERE trip_no = ${tripNo}), m.pickup_id
            FROM unnest(${moving}::int[], ${moving.map((id) => stopOf.get(id) ?? null)}::int[])
                 WITH ORDINALITY AS m(id, pickup_id, n)
            ORDER BY m.n
          `;
          yield* touchTrip(sql, tripNo);
        }).pipe(
          tellingLateArrivals(sql, ids),
          atomic(sql),
          Effect.withSpan("CollectionTripService.plan"),
        );
      };

      const setStatuses = Effect.fn("CollectionTripService.setStatuses")(function* (
        input: SetCollectionStatusesPayload,
      ) {
        const by = yield* actorId;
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
                `;
          if (rows.length === 0) return yield* notFound("PurchaseOrderLine", change.poLineId);
        }
      }, atomic(sql));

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
        `;

      /**
       * A new collection stop on `tripNo`, after `afterStops` delivery stops (null: after the
       * last stop of either kind). Inside the caller's transaction.
       */
      const insertPickup = Effect.fn("CollectionTripService.insertPickup")(function* (
        tripNo: number,
        { supplierCode, addressId }: Source,
        notes: string,
        afterStops: number | null,
      ) {
        const order = yield* readOrder(sql, tripNo);
        const [row] = yield* sql<{ id: number }>`
          INSERT INTO trip_pickups (trip_no, seq, supplier_code, supplier_address_id, notes)
          VALUES (${tripNo}, ${nextSeq(sql, tripNo)}, ${supplierCode}, ${addressId}, ${notes})
          RETURNING id
        `;
        const pickupId = row!.id;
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
          placed.splice(at < 0 ? placed.length : at, 0, { pickupId, afterStops });
          yield* writeOrder(sql, tripNo, arrange(order, stops, placed));
        }
        return pickupId;
      });

      /** The collection stops of delivery trips, in each trip's order. */
      const pickupsOf = Effect.fn("CollectionTripService.pickupsOf")(function* (
        tripNos: ReadonlyArray<number>,
      ) {
        if (tripNos.length === 0) return [];
        const pickups = yield* sql`
          ${sql.literal(PICKUP_SELECT)}
          WHERE p.trip_no IN ${sql.in(tripNos)}
          ORDER BY p.trip_no, p.seq, p.id
        `.pipe(rowsAs(PickupRow));
        if (pickups.length === 0) return [];
        const lines = yield* sql`
          ${sql.literal(COLLECTION_SELECT)}
          WHERE tc.pickup_id IN ${sql.in(pickups.map((p) => p.pickupId))}
          ORDER BY tc.seq, tc.purchase_order_line_id
        `.pipe(rowsAs(CollectionRow));
        return pickups.map(
          (p): TripPickupRow => ({
            ...p,
            collections: lines.filter((l) => l.pickupId === p.pickupId).map(toCollection),
          }),
        );
      });

      /** Add or change a collection stop on a planned delivery trip. */
      const savePickup = Effect.fn("CollectionTripService.savePickup")(function* ({
        tripNo,
        supplierCode,
        supplierAddressId: addressId = null,
        collections,
        ...input
      }: SaveTripPickupPayload) {
        const trip = yield* lockPlanned(sql, "any", tripNo, "change its collection stops");
        if (trip.kind !== "delivery")
          return yield* tripState(
            tripNo,
            "A collection trip collects without stops: add the lines to it instead",
          );
        const suppliers = yield* sql`SELECT 1 FROM suppliers WHERE code = ${supplierCode}`;
        if (suppliers.length === 0) return yield* notFound("Supplier", supplierCode);
        if (addressId !== null) {
          const addresses = yield* sql`
            SELECT 1 FROM supplier_addresses
            WHERE id = ${addressId} AND supplier_code = ${supplierCode}
          `;
          if (addresses.length === 0)
            return yield* notFound("Supplier address", `${supplierCode} ${addressId}`);
        }
        const ids = collections.map((c) => c.poLineId);
        const sources = yield* sourcesOf(ids);
        for (const id of ids) {
          const source = sources.find((s) => s.id === id);
          if (!source) return yield* notFound("PurchaseOrderLine", id);
          if (source.supplierCode !== supplierCode)
            return yield* invalid(
              `${lineName(source)} is bought from ${source.supplierCode}, not ${supplierCode}`,
            );
        }
        const notes = input.notes?.trim();
        let { pickupId } = input;
        if (pickupId === undefined)
          pickupId = yield* insertPickup(
            tripNo,
            { supplierCode, addressId },
            notes ?? "",
            input.afterStops ?? null,
          );
        else {
          const updated = yield* sql`
            UPDATE trip_pickups
            SET supplier_code = ${supplierCode}, supplier_address_id = ${addressId},
                updated_at = now()
                ${notes === undefined ? sql`` : sql`, notes = ${notes}`}
            WHERE id = ${pickupId} AND trip_no = ${tripNo} AND kind = 'collect'
            RETURNING id
          `;
          if (updated.length === 0)
            return yield* notFound("Collection stop", `${tripLabel(tripNo)} ${pickupId}`);
          const collected = yield* sql`
            SELECT 1 FROM trip_collections
            WHERE pickup_id = ${pickupId} AND collected_qty IS NOT NULL
              AND purchase_order_line_id NOT IN ${sql.in(ids)}
            LIMIT 1
          `;
          if (collected.length > 0)
            return yield* tripState(tripNo, "A line collected at this stop can't come off it");
        }
        yield* writeCollections(tripNo, collections, pickupId);
        yield* touchTrip(sql, tripNo);
      }, atomic(sql));

      /** Take a collection stop off a planned delivery trip. */
      const removePickup = Effect.fn("CollectionTripService.removePickup")(function* (
        tripNo: number,
        pickupId: number,
      ) {
        const trip = yield* lockPlanned(sql, "any", tripNo, "change its collection stops");
        const pickup = yield* sql<{ collected: boolean; kind: string }>`
          SELECT EXISTS (SELECT 1 FROM trip_collections tc
                         WHERE tc.pickup_id = p.id AND tc.collected_qty IS NOT NULL) AS collected,
                 p.kind
          FROM trip_pickups p WHERE p.id = ${pickupId} AND p.trip_no = ${tripNo}
        `.pipe(oneOr(notFound("Collection stop", `${tripLabel(tripNo)} ${pickupId}`)));
        if (pickup.collected) return yield* tripState(tripNo, COLLECTED_HERE);
        // A quick stop comes off the trip and waits on its day on the delivery board.
        if (pickup.kind !== "collect")
          yield* sql`
            UPDATE trip_pickups
            SET trip_no = NULL, seq = NULL, lane = 'day', plan_date = ${trip.tripDate}::date,
                updated_at = now()
            WHERE id = ${pickupId}
          `;
        else yield* sql`DELETE FROM trip_pickups WHERE id = ${pickupId}`;
        yield* touchTrip(sql, tripNo);
      }, atomic(sql));

      /**
       * The trip is back at the plant: what it was to collect and has not recorded is collected
       * (as a collection trip's Done). Inside the caller's transaction.
       */
      const finishCollections = (tripNo: number, by: string) =>
        sql`
          UPDATE trip_collections tc
          SET collected_qty = ${sql.literal(TRIP_QTY)}
          FROM purchase_order_lines l
          WHERE l.id = tc.purchase_order_line_id AND tc.trip_no = ${tripNo}
            AND tc.collected_qty IS NULL
        `.pipe(Effect.andThen(markCollected(tripNo, null, by)));

      /**
       * The driver picked up a line of the trip, all the trip was to collect or `quantity` of it
       * (or did not after all: back to ready). The line is Collected once nothing is left to
       * collect. The first pick-up puts a planned trip on the road and the last makes it done;
       * taking one back from a done trip puts it back on the road.
       */
      const confirm = Effect.fn("CollectionTripService.confirm")(function* (
        tripNo: number,
        poLineId: number,
        collected: boolean,
        quantity?: number,
      ) {
        const by = yield* actorId;
        return yield* Effect.gen(function* () {
          yield* lockTrip(sql, "any", tripNo);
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
                `;
            if (line && quantity > line.qty)
              return yield* invalid(
                `Only ${line.qty} is to be collected on this trip, not ${quantity}`,
              );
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
                  `
            : yield* sql`
                    UPDATE trip_collections SET collected_qty = NULL
                    WHERE trip_no = ${tripNo} AND purchase_order_line_id = ${poLineId}
                    RETURNING trip_no
                  `;
          if (rows.length === 0)
            return yield* notFound("Collection", `${tripLabel(tripNo)} PO line ${poLineId}`);
          if (collected) yield* markCollected(tripNo, poLineId, by);
          else
            yield* sql`
                  UPDATE purchase_order_lines
                  SET collection_status = 'ready', collection_status_at = now(),
                      collection_status_by = ${by}
                  WHERE id = ${poLineId} AND collection_status = 'collected'
                `;
          yield* settleTrip(sql, tripNo, true);
        }).pipe(saving(tripNo, "any"));
      });

      /** The pickup, locked: the trip it is on, if any. */
      const lockPickup = Effect.fn("CollectionTripService.lockPickup")(function* (
        pickupId: number,
      ) {
        const [row] = yield* sql<{ kind: string; tripNo: number | null }>`
          SELECT kind, trip_no AS "tripNo" FROM trip_pickups WHERE id = ${pickupId} FOR UPDATE
        `;
        return row?.kind === "collect" ? row.tripNo : yield* notFound("PO pickup", pickupId);
      });

      /** Lines were collected at the stop: it stays on its trip. */
      const refuseCollected = Effect.fn("CollectionTripService.refuseCollected")(function* (
        tripNo: number,
        pickupId: number,
      ) {
        const collected = yield* sql`
          SELECT 1 FROM trip_collections
          WHERE pickup_id = ${pickupId} AND collected_qty IS NOT NULL LIMIT 1
        `;
        if (collected.length > 0) return yield* tripState(tripNo, COLLECTED_HERE);
      });

      /**
       * Move a PO pickup: off its trip its lines wait on it, onto a planned delivery trip they
       * become the trip's collections at it. Inside the caller's transaction.
       */
      const placePickup = Effect.fn("CollectionTripService.placePickup")(function* (
        pickupId: number,
        { tripNo: to, lane, date }: BoardPlace,
      ) {
        const from = yield* lockPickup(pickupId);
        if (from !== null && from !== to) {
          yield* lockPlanned(sql, "any", from, "move its stops");
          yield* refuseCollected(from, pickupId);
          // Its lines wait on the stop again, in their order.
          yield* sql`
            INSERT INTO trip_pickup_lines (pickup_id, purchase_order_line_id, seq)
            SELECT ${pickupId}, purchase_order_line_id,
                   row_number() OVER (ORDER BY seq, purchase_order_line_id)
            FROM trip_collections WHERE pickup_id = ${pickupId}
            ON CONFLICT DO NOTHING
          `;
          yield* sql`DELETE FROM trip_collections WHERE pickup_id = ${pickupId}`;
          yield* sql`UPDATE trip_pickups SET trip_no = NULL, seq = NULL WHERE id = ${pickupId}`;
          yield* touchTrip(sql, from);
        }
        if (to !== null && from !== to) {
          const trip = yield* lockPlanned(sql, "any", to, "add to it");
          if (trip.kind !== "delivery") return yield* noTrip("delivery", to);
          const waiting = yield* sql<{ id: number }>`
            SELECT purchase_order_line_id AS id FROM trip_pickup_lines
            WHERE pickup_id = ${pickupId} ORDER BY seq, purchase_order_line_id
          `;
          const ids = waiting.map((w) => w.id);
          // Lines received or collected in full since have nothing left to fetch.
          const byId = yield* lockLines(to, ids);
          const keep = ids.filter((id) => (byId.get(id)?.toCollect ?? 0) > 0);
          if (keep.length === 0)
            return yield* tripState(to, "Nothing is left to collect at this PO pickup");
          yield* sql`
            UPDATE trip_pickups SET trip_no = ${to}, seq = ${nextSeq(sql, to)}
            WHERE id = ${pickupId}
          `;
          yield* sql`DELETE FROM trip_pickup_lines WHERE pickup_id = ${pickupId}`;
          yield* writeCollections(
            to,
            keep.map((poLineId) => ({ poLineId })),
            pickupId,
          );
          yield* touchTrip(sql, to);
        }
        yield* sql`
          UPDATE trip_pickups SET lane = ${lane}, plan_date = ${date}, updated_at = now()
          WHERE id = ${pickupId}
        `;
      });

      /**
       * PO pickups on the delivery board (docs/transport.md, "Board stops"): the lines, one stop
       * per supplier and collection address, placed in a lane, on a day or on a planned
       * delivery trip. Inside the caller's transaction.
       */
      const addPoPickups = Effect.fn("CollectionTripService.addPoPickups")(function* (
        poLineIds: ReadonlyArray<number>,
        place: BoardPlace,
        notes: string,
        userId: string,
      ) {
        const ids = [...new Set(poLineIds)];
        yield* checkLines(null, ids);
        const sources = yield* bySource(ids);
        // Off the planned trips and other PO pickups they were on: a line is in one place.
        yield* offPlannedTrips(ids, null);
        const made: Array<number> = [];
        for (const source of sources) {
          // Made waiting on the day (a trip's day) first, then put on the trip.
          const [row] = yield* sql<{ id: number }>`
            INSERT INTO trip_pickups (kind, supplier_code, supplier_address_id, notes, lane,
                                      plan_date, created_by)
            VALUES ('collect', ${source.supplierCode}, ${source.addressId}, ${notes},
                    ${place.lane}, ${place.date}, ${userId})
            RETURNING id
          `;
          const pickupId = row!.id;
          yield* sql`
            INSERT INTO trip_pickup_lines (pickup_id, purchase_order_line_id, seq)
            SELECT ${pickupId}, l.id, l.n
            FROM unnest(${source.ids}::int[]) WITH ORDINALITY AS l(id, n) ORDER BY l.n
          `;
          if (place.tripNo !== null) yield* placePickup(pickupId, place);
          made.push(pickupId);
        }
        return made;
      });

      /** Delete a PO pickup, off the board and its trip. Inside the caller's transaction. */
      const deletePickup = Effect.fn("CollectionTripService.deletePickup")(function* (
        pickupId: number,
      ) {
        const tripNo = yield* lockPickup(pickupId);
        if (tripNo !== null) {
          yield* lockPlanned(sql, "any", tripNo, "change its stops");
          yield* refuseCollected(tripNo, pickupId);
          yield* touchTrip(sql, tripNo);
        }
        yield* sql`DELETE FROM trip_pickups WHERE id = ${pickupId}`;
      });

      return {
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
      };
    }),
  },
) {
  static readonly layer = Layer.effect(CollectionTripService, CollectionTripService.make);
}
