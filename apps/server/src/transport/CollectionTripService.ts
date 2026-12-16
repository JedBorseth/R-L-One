import {
  COLLECTION_TRIP_LIST_LIMIT,
  type CollectionTrip,
  type CreateCollectionTripPayload,
  type CurrentUser,
  InvalidState,
  IsoDate,
  type ListCollectionTripsPayload,
  NotFound,
  type PlanCollectionsPayload,
  type SetCollectionStatusesPayload,
  type SetTripCollectionsPayload,
  TripCollection,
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
import { actorId } from "../shared/Actor.ts";
import { Sequences } from "../shared/Sequences.ts";
import { toCollectSql } from "./collectionSql.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";

/**
 * Collection trips (docs/transport.md, "Collection trips"; OrderlineBOX PCKm031): trips of
 * kind `collection` in the same `trips` table as delivery trips, whose items are purchase
 * order lines in `trip_collections`. Also the PO lines' collection status (PCKe019).
 */

const TripRow = Schema.Struct({
  tripNo: Schema.Int,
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

const CollectionRow = Schema.Struct({ ...TripCollection.fields, tripNo: Schema.Int });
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
  SELECT r.trip_no AS "tripNo", r.trip_date::text AS "tripDate", r.status,
         r.truck_code AS "truckCode", t.name AS "truckName", t.floor_spots AS "floorSpots",
         t.stack_high AS "stackHigh", r.driver_code AS "driverCode", dr.name AS "driverName",
         r.depart_at AS "departAt", r.notes,
         r.dispatched_at AS "dispatchedAt", r.done_at AS "doneAt"
  FROM trips r
  JOIN trucks t ON t.code = r.truck_code
  LEFT JOIN drivers dr ON dr.code = r.driver_code
  WHERE r.kind = 'collection'`;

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
 * sheet area (board) or the item's blank area.
 */
const COLLECTION_SELECT = `
  SELECT tc.trip_no AS "tripNo", tc.seq, l.id AS "poLineId", l.po_no AS "poNo",
         l.line_no AS "lineNo", po.supplier_code AS "supplierCode", s.name AS "supplierName",
         CASE WHEN sa.id IS NULL
              THEN json_build_object('name', s.name, 'lines', s.address_lines, 'city', s.city,
                                     'region', s.region, 'postcode', s.postcode,
                                     'country', s.country, 'phone', s.phone)
              ELSE json_build_object('name', coalesce(nullif(sa.name, ''), s.name),
                                     'lines', sa.address_lines, 'city', sa.city,
                                     'region', sa.region, 'postcode', sa.postcode,
                                     'country', sa.country,
                                     'phone', coalesce(nullif(sa.phone, ''), s.phone))
         END AS "collectFrom",
         pt.part_no AS "partNo", l.description, l.quantity::float8 AS quantity,
         ${OUTSTANDING}::float8 AS "outstandingQty", l.received_qty::float8 AS "receivedQty",
         q.qty::float8 AS "tripQty", tc.quantity IS NOT NULL AS "tripQtySet",
         tc.collected_qty::float8 AS "collectedQty",
         l.unit_code AS "unitCode", l.due_on::text AS "dueOn",
         coalesce(sol.order_no, wsol.order_no, po.sales_order_no) AS "linkedOrderNo",
         lc.code AS "customerCode", lc.name AS "customerName",
         coalesce(ptp.total, tc.pallets,
                  greatest(CASE WHEN pv.pallet_qty > 0
                                THEN ceil(q.qty / pv.pallet_qty) END, 1))::int AS pallets,
         (ptp.total IS NOT NULL OR tc.pallets IS NOT NULL) AS "palletsSet",
         coalesce(ptp.types, '[]'::json) AS "palletTypes",
         (CASE WHEN l.price_basis = 'per_msf' AND l.sheet_ft2 IS NOT NULL
                 THEN round(q.qty * l.sheet_ft2, 2)
               WHEN pv.blank_width_16ths > 0 AND pv.blank_length_16ths > 0
                 THEN round(q.qty * pv.blank_width_16ths * pv.blank_length_16ths / 256.0 / 144, 2)
          END)::float8 AS "areaFt2",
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
  LEFT JOIN sales_order_lines wsol ON wsol.id = lw.sales_order_line_id
  LEFT JOIN sales_orders lso ON lso.order_no = coalesce(sol.order_no, wsol.order_no, po.sales_order_no)
  LEFT JOIN customers lc ON lc.code = lso.customer_code
  CROSS JOIN LATERAL (SELECT ${TRIP_QTY} AS qty) q
  LEFT JOIN LATERAL (
    SELECT sum(tp.pallets) AS total,
           json_agg(json_build_object('palletTypeCode', tp.pallet_type_code,
                                      'description', coalesce(rc.description, ''),
                                      'pallets', tp.pallets)
                    ORDER BY rc.sort_order, tp.pallet_type_code) AS types
    FROM trip_collection_pallets tp
    LEFT JOIN reference_codes rc ON rc.kind = 'pallet_type' AND rc.code = tp.pallet_type_code
    WHERE tp.trip_no = tc.trip_no AND tp.purchase_order_line_id = tc.purchase_order_line_id
    HAVING count(*) > 0
  ) ptp ON true`;

const buildTrip = (row: TripRow, collections: ReadonlyArray<TripCollection>): CollectionTrip => ({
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
      input: ListCollectionTripsPayload,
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
    ) => Effect.Effect<CollectionTrip, NotFound, CurrentUser>;
  }
>()("rl-one/transport/CollectionTripService") {
  static readonly layer = Layer.effect(
    CollectionTripService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const setup = yield* TransportSetupRepo;

      const tripRows = (where: Statement.Fragment, lock = false) =>
        sql`
          ${sql.literal(TRIP_SELECT)} AND ${where}
          ORDER BY r.trip_date, r.depart_at NULLS FIRST, r.trip_no
          ${lock ? sql`FOR UPDATE OF r` : sql``}
        `.pipe(Effect.flatMap(decodeTrips), Effect.orDie);

      const tripsWhere = Effect.fn("CollectionTripService.trips")(function* (
        where: Statement.Fragment,
      ) {
        const rows = yield* tripRows(where);
        if (rows.length === 0) return [];
        const collections = yield* sql`
          ${sql.literal(COLLECTION_SELECT)}
          WHERE tc.trip_no IN ${sql.in(rows.map((r) => r.tripNo))}
          ORDER BY tc.trip_no, tc.seq
        `.pipe(Effect.flatMap(decodeCollections), Effect.orDie);
        const byTrip = new Map<number, Array<TripCollection>>();
        for (const { tripNo, ...c } of collections) {
          const list = byTrip.get(tripNo) ?? [];
          list.push(c);
          byTrip.set(tripNo, list);
        }
        return rows.map((r) => buildTrip(r, byTrip.get(r.tripNo) ?? []));
      });

      const get = Effect.fn("CollectionTripService.get")(function* (tripNo: number) {
        const [trip] = yield* tripsWhere(sql`r.trip_no = ${tripNo}`);
        if (!trip)
          return yield* new NotFound({ entity: "Collection trip", key: tripLabel(tripNo) });
        return trip;
      });

      const lockTrip = Effect.fn("CollectionTripService.lockTrip")(function* (tripNo: number) {
        const [row] = yield* tripRows(sql`r.trip_no = ${tripNo}`, true);
        if (!row) return yield* new NotFound({ entity: "Collection trip", key: tripLabel(tripNo) });
        return row;
      });

      const lockPlanned = Effect.fn("CollectionTripService.lockPlanned")(function* (
        tripNo: number,
        doing: string,
      ) {
        const row = yield* lockTrip(tripNo);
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

      /** Take lines off the planned trips (other than `tripNo`) that have not collected them. */
      const offPlannedTrips = (ids: ReadonlyArray<number>, tripNo: number | null) =>
        ids.length === 0
          ? Effect.void
          : sql`
              DELETE FROM trip_collections tc
              USING trips tr
              WHERE tr.trip_no = tc.trip_no AND tr.status = 'planned'
                AND tc.collected_qty IS NULL
                AND tc.purchase_order_line_id IN ${sql.in(ids)}
                ${tripNo === null ? sql`` : sql`AND tc.trip_no <> ${tripNo}`}
            `.pipe(Effect.asVoid, Effect.orDie);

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

      const writeCollections = Effect.fn("CollectionTripService.writeCollections")(function* (
        tripNo: number,
        collections: SetTripCollectionsPayload["collections"],
      ) {
        const ids = collections.map((c) => c.poLineId);
        const twice = ids.find((id, i) => ids.indexOf(id) !== i);
        if (twice !== undefined)
          return yield* new ValidationFailed({ message: `PO line ${twice} is on the trip twice` });
        yield* checkPalletTypes(collections);
        const byId = yield* checkLines(tripNo, ids);
        yield* sql`
          DELETE FROM trip_collections
          WHERE trip_no = ${tripNo}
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
            INSERT INTO trip_collections (trip_no, purchase_order_line_id, seq, quantity, pallets)
            VALUES (${tripNo}, ${c.poLineId}, ${++seq}, ${quantity}, ${pallets})
            ON CONFLICT (trip_no, purchase_order_line_id)
            DO UPDATE SET seq = EXCLUDED.seq, quantity = EXCLUDED.quantity,
                          pallets = EXCLUDED.pallets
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
      });

      const list = Effect.fn("CollectionTripService.list")(function* (
        input: ListCollectionTripsPayload,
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
          LIMIT ${COLLECTION_TRIP_LIST_LIMIT}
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
                );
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
                `.pipe(Effect.orDie);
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
              yield* writeCollections(input.tripNo, input.collections);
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
              if (status === "done") {
                yield* sql`
                  UPDATE trip_collections tc
                  SET collected_qty = ${sql.literal(TRIP_QTY)}
                  FROM purchase_order_lines l
                  WHERE l.id = tc.purchase_order_line_id AND tc.trip_no = ${tripNo}
                    AND tc.collected_qty IS NULL
                `.pipe(Effect.orDie);
                yield* markCollected(tripNo, null, by);
              }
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
              yield* lockPlanned(tripNo, "add to it");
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
              for (const id of moving)
                yield* sql`
                  INSERT INTO trip_collections (trip_no, purchase_order_line_id, seq)
                  VALUES (${tripNo}, ${id}, ${++seq})
                `.pipe(Effect.orDie);
              yield* touch(tripNo);
            }),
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
              yield* lockTrip(tripNo);
              yield* lockLines(tripNo, [poLineId]);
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
              const [left] = yield* sql<{ n: number }>`
                SELECT count(*)::int AS n FROM trip_collections
                WHERE trip_no = ${tripNo} AND collected_qty IS NULL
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
        return yield* get(tripNo).pipe(Effect.orDie);
      });

      return CollectionTripService.of({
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
