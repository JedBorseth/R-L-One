import {
  type CreateTripPayload,
  type CurrentUser,
  deliveryWindowRange,
  InvalidState,
  IsoDate,
  minutesOfDay,
  NotFound,
  type PlanStop,
  type PlanTripsPayload,
  planTrips,
  type SetTripStopsPayload,
  type TransportSettings,
  type Trip,
  type TripBoard,
  type TripPlanResult,
  TripStatus,
  TripStop,
  type TripStopOnTrip,
  timeOfDay,
  tripLabel,
  tripTimeline,
  type UpdateTripPayload,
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
import { DELIVERY_COLUMNS, DELIVERY_JOIN, DeliveryFields, deliveryOf } from "./stopDeliveries.ts";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";

const TripRow = Schema.Struct({
  tripNo: Schema.Int,
  tripDate: IsoDate,
  status: TripStatus,
  truckCode: Schema.String,
  truckName: Schema.String,
  floorSpots: Schema.Int,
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

const { delivery: _delivery, ...stopFields } = TripStop.fields;
const StopRow = Schema.Struct({
  ...stopFields,
  ...DeliveryFields,
  tripNo: Schema.NullOr(Schema.Int),
  seq: Schema.NullOr(Schema.Int),
  status: Schema.String,
  deliveryMethod: Schema.String,
});
type StopRow = typeof StopRow.Type;
const decodeStops = Schema.decodeUnknownEffect(Schema.Array(StopRow));

const TRIP_SELECT = `
  SELECT r.trip_no AS "tripNo", r.trip_date::text AS "tripDate", r.status,
         r.truck_code AS "truckCode", t.name AS "truckName", t.floor_spots AS "floorSpots",
         t.max_weight_lb::float8 AS "maxWeightLb", r.driver_code AS "driverCode",
         dr.name AS "driverName", r.depart_at AS "departAt", r.notes,
         r.dispatched_at AS "dispatchedAt", r.done_at AS "doneAt"
  FROM trips r
  JOIN trucks t ON t.code = r.truck_code
  LEFT JOIN drivers dr ON dr.code = r.driver_code`;

/**
 * A despatch as a stop. The goods go to the delivery address when it has one, else the
 * account's own; a delivery address with no name or phone takes the account's. A delivery
 * address not on the map has no location: the account's would send the truck to the wrong
 * place. Each pallet takes a floor spot unless the trip says otherwise.
 */
const STOP_SELECT = `
  SELECT d.despatch_no AS "despatchNo", d.despatch_date::text AS "despatchDate",
         d.customer_code AS "customerCode", c.name AS "customerName",
         (SELECT coalesce(json_agg(po ORDER BY po), '[]'::json) FROM (
            SELECT DISTINCT coalesce(nullif(sol.customer_po, ''), so.customer_po) AS po
            FROM despatch_lines dl
            JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
            JOIN sales_orders so ON so.order_no = sol.order_no
            WHERE dl.despatch_no = d.despatch_no
          ) pos WHERE po <> '') AS "customerPos",
         CASE WHEN da.id IS NULL
              THEN json_build_object('name', c.name, 'lines', c.address_lines, 'city', c.city,
                                     'region', c.region, 'postcode', c.postcode,
                                     'country', c.country, 'phone', c.phone)
              ELSE json_build_object('name', coalesce(nullif(da.name, ''), c.name),
                                     'lines', da.address_lines, 'city', da.city,
                                     'region', da.region, 'postcode', da.postcode,
                                     'country', da.country,
                                     'phone', coalesce(nullif(da.phone, ''), c.phone))
         END AS "deliverTo",
         CASE WHEN da.id IS NOT NULL AND da.latitude IS NOT NULL
                THEN json_build_object('lat', da.latitude::float8, 'lng', da.longitude::float8)
              WHEN da.id IS NULL AND c.latitude IS NOT NULL
                THEN json_build_object('lat', c.latitude::float8, 'lng', c.longitude::float8)
         END AS location,
         d.delivery_window AS "deliveryWindow", d.call_ahead AS "callAhead",
         d.call_ahead_note AS "callAheadNote", c.delivery_instructions AS "deliveryInstructions",
         coalesce(p.pallets, 0)::int AS pallets,
         coalesce(ts.spots, greatest(coalesce(p.pallets, 0), 1))::int AS spots,
         ts.spots IS NOT NULL AS "spotsSet",
         d.gross_weight::float8 AS "weightLb", ts.called_at AS "calledAt",
         ts.trip_no AS "tripNo", ts.seq, d.status, d.delivery_method AS "deliveryMethod",
         ${DELIVERY_COLUMNS}
  FROM despatch_notes d
  JOIN customers c ON c.code = d.customer_code
  LEFT JOIN delivery_addresses da ON da.id = d.delivery_address_id
  LEFT JOIN trip_stops ts ON ts.despatch_no = d.despatch_no
  ${DELIVERY_JOIN}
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
  location: row.location,
  deliveryWindow: row.deliveryWindow,
  callAhead: row.callAhead,
  callAheadNote: row.callAheadNote,
  deliveryInstructions: row.deliveryInstructions,
  pallets: row.pallets,
  spots: row.spots,
  spotsSet: row.spotsSet,
  weightLb: row.weightLb,
  calledAt: row.calledAt,
  delivery: deliveryOf(row),
});

const planStop = (s: TripStop): PlanStop => ({
  id: s.despatchNo,
  location: s.location,
  spots: s.spots,
  weightLb: s.weightLb ?? 0,
  window: deliveryWindowRange(s.deliveryWindow),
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

/** The trip with its stops in order, its load and, with the plant on the map, its clock. */
const buildTrip = (
  row: TripRow,
  stops: ReadonlyArray<TripStop>,
  settings: TransportSettings,
): Trip => {
  const timing = timingOf(settings);
  const startMin = minutesOfDay(row.departAt ?? settings.departAt);
  const timeline = timing ? tripTimeline(stops.map(planStop), startMin, timing) : null;
  const onTrip: Array<TripStopOnTrip> = stops.map((s, i) => {
    const t = timeline?.stops[i];
    return {
      ...s,
      seq: i + 1,
      arriveAt: t?.arriveMin == null ? null : timeOfDay(t.arriveMin),
      legKm: t?.legKm ?? null,
      lateMinutes: t?.lateMin ?? 0,
    };
  });
  return {
    tripNo: row.tripNo,
    tripDate: row.tripDate,
    status: row.status,
    truckCode: row.truckCode,
    truckName: row.truckName,
    floorSpots: row.floorSpots,
    maxWeightLb: row.maxWeightLb,
    driverCode: row.driverCode,
    driverName: row.driverName,
    departAt: row.departAt,
    notes: row.notes,
    stops: onTrip,
    spotsUsed: stops.reduce((n, s) => n + s.spots, 0),
    weightLb: Math.round(stops.reduce((n, s) => n + (s.weightLb ?? 0), 0) * 10) / 10,
    stopsWithoutWeight: stops.filter((s) => s.weightLb === null).length,
    estimate:
      timeline && stops.length > 0
        ? {
            leavesAt: timeOfDay(timeline.startMin),
            backAt: timeOfDay(timeline.endMin),
            totalKm: timeline.totalKm,
            lateStops: timeline.stops.filter((s) => s.lateMin > 0).length,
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
    readonly setStatus: (
      tripNo: number,
      status: TripStatus,
    ) => Effect.Effect<Trip, NotFound | InvalidState>;
    readonly setCalled: (
      tripNo: number,
      despatchNo: number,
      called: boolean,
    ) => Effect.Effect<Trip, NotFound>;
    readonly remove: (tripNo: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly plan: (
      input: PlanTripsPayload,
    ) => Effect.Effect<TripPlanResult, ValidationFailed, CurrentUser>;
  }
>()("rl-one/transport/TripService") {
  static readonly layer = Layer.effect(
    TripService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const setup = yield* TransportSetupRepo;

      const tripRows = (where: Statement.Fragment, lock = false) =>
        sql`
          ${sql.literal(TRIP_SELECT)} WHERE ${where}
          ORDER BY r.trip_date, r.depart_at NULLS FIRST, r.trip_no
          ${lock ? sql`FOR UPDATE OF r` : sql``}
        `.pipe(Effect.flatMap(decodeTrips), Effect.orDie);

      const stopsOf = (tripNos: ReadonlyArray<number>) =>
        tripNos.length === 0
          ? Effect.succeed(new Map<number, Array<TripStop>>())
          : sql`
              ${sql.literal(STOP_SELECT)}
              WHERE ts.trip_no IN ${sql.in(tripNos)}
              ORDER BY ts.trip_no, ts.seq
            `.pipe(
              Effect.flatMap(decodeStops),
              Effect.orDie,
              Effect.map((rows) => {
                const byTrip = new Map<number, Array<TripStop>>();
                for (const row of rows) {
                  const list = byTrip.get(row.tripNo!) ?? [];
                  list.push(toStop(row));
                  byTrip.set(row.tripNo!, list);
                }
                return byTrip;
              }),
            );

      const tripsWhere = Effect.fn("TripService.trips")(function* (where: Statement.Fragment) {
        const rows = yield* tripRows(where);
        const stops = yield* stopsOf(rows.map((r) => r.tripNo));
        const settings = yield* setup.settings;
        return rows.map((r) => buildTrip(r, stops.get(r.tripNo) ?? [], settings));
      });

      /** Own-truck despatches of the date on no trip. */
      const waiting = (date: string) =>
        sql`
          ${sql.literal(STOP_SELECT)}
          WHERE d.status = 'confirmed' AND d.delivery_method = 'own_truck'
            AND d.despatch_date = ${date}::date AND ts.despatch_no IS NULL
          ORDER BY d.despatch_no
        `.pipe(
          Effect.flatMap(decodeStops),
          Effect.orDie,
          Effect.map((rows) => rows.map(toStop)),
        );

      const board = Effect.fn("TripService.board")(function* (date: IsoDate) {
        const trips = yield* tripsWhere(sql`r.trip_date = ${date}::date`);
        return { date, trips, waiting: yield* waiting(date) };
      });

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

      /**
       * Replace the trip's stops. Call-ahead ticks stay with their despatch. Runs inside the
       * caller's transaction, with the trip locked.
       */
      const writeStops = Effect.fn("TripService.writeStops")(function* (
        tripNo: number,
        stops: SetTripStopsPayload["stops"],
      ) {
        const nos = stops.map((s) => s.despatchNo);
        const twice = nos.find((no, i) => nos.indexOf(no) !== i);
        if (twice !== undefined)
          return yield* new ValidationFailed({ message: `BOL ${twice} is on the trip twice` });
        const rows =
          nos.length === 0
            ? []
            : yield* sql`${sql.literal(STOP_SELECT)} WHERE d.despatch_no IN ${sql.in(nos)}`.pipe(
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
          if (row.tripNo !== null && row.tripNo !== tripNo)
            return yield* tripState(tripNo, `BOL ${no} is on ${tripLabel(row.tripNo)}`);
        }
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
              yield* writeStops(input.tripNo, input.stops);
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

      const setStatus = Effect.fn("TripService.setStatus")(function* (
        tripNo: number,
        status: TripStatus,
      ) {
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
                  JOIN stop_deliveries sd ON sd.despatch_no = ts.despatch_no
                  WHERE ts.trip_no = ${tripNo}
                `.pipe(Effect.orDie);
                if (Number(delivered?.n ?? 0) > 0)
                  return yield* tripState(tripNo, "Deliveries are recorded on it, so it stays out");
              }
              if (status === "dispatched" && row.status === "planned") {
                const [stops] = yield* sql`
                  SELECT count(*)::int AS n FROM trip_stops WHERE trip_no = ${tripNo}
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

      const remove = Effect.fn("TripService.remove")(function* (tripNo: number) {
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

      const plan = Effect.fn("TripService.plan")(function* (input: PlanTripsPayload) {
        const settings = yield* setup.settings;
        const timing = timingOf(settings);
        if (!timing)
          return yield* new ValidationFailed({
            message: "Put the plant on the map in Setup > Transport first",
          });
        const allTrucks = yield* setup.listTrucks(false);
        const trucks = input.truckCodes
          ? input.truckCodes.map((code) => allTrucks.find((t) => t.code === code))
          : allTrucks;
        const missing = input.truckCodes?.find((_, i) => !trucks[i]);
        if (missing !== undefined)
          return yield* new ValidationFailed({ message: `${missing} is not an active truck` });
        const fleet = trucks.filter((t) => t !== undefined);
        if (fleet.length === 0)
          return yield* new ValidationFailed({ message: "Add a truck in Setup > Transport first" });

        const day = yield* board(input.date);
        const planned = day.trips.filter((t) => t.status === "planned");
        const stops: Array<TripStop> = [...day.waiting, ...planned.flatMap((t) => t.stops)];
        // A truck already out that day starts its next trip when it is back and reloaded.
        const freeAt: Record<string, number> = {};
        for (const trip of day.trips) {
          if (trip.status === "planned" || !trip.estimate) continue;
          const back = minutesOfDay(trip.estimate.backAt) + timing.reloadMinutes;
          freeAt[trip.truckCode] = Math.max(freeAt[trip.truckCode] ?? 0, back);
        }
        const result = planTrips({
          stops: stops.map(planStop),
          trucks: fleet,
          timing,
          startMin: minutesOfDay(settings.departAt),
          freeAt,
        });
        const byNo = new Map(stops.map((s) => [s.despatchNo, s]));
        const proposed = result.trips.map((t) => {
          const truck = fleet.find((f) => f.code === t.truckCode)!;
          const on = t.stopIds.map((id) => byNo.get(id)!);
          return {
            truck,
            departAt: timeOfDay(t.startMin),
            backAt: timeOfDay(t.timeline.endMin),
            totalKm: t.timeline.totalKm,
            spots: on.reduce((n, s) => n + s.spots, 0),
            weightLb: Math.round(on.reduce((n, s) => n + (s.weightLb ?? 0), 0) * 10) / 10,
            stops: on,
          };
        });

        let tripNos: ReadonlyArray<number | null> = proposed.map(() => null);
        if (input.apply === true) {
          tripNos = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                if (planned.length > 0) {
                  yield* sql`
                    DELETE FROM trips
                    WHERE trip_no IN ${sql.in(planned.map((t) => t.tripNo))} AND status = 'planned'
                  `.pipe(Effect.orDie);
                }
                const made: Array<number> = [];
                for (const p of proposed) {
                  const tripNo = yield* insertTrip({
                    tripDate: input.date,
                    truckCode: p.truck.code,
                    driverCode: p.truck.usualDriverCode,
                    departAt: p.departAt === settings.departAt ? null : p.departAt,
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
                return made;
              }),
            )
            .pipe(Effect.orDie);
        }

        return {
          trips: proposed.map((p, i) => ({
            truckCode: p.truck.code,
            truckName: p.truck.name,
            departAt: p.departAt,
            backAt: p.backAt,
            totalKm: p.totalKm,
            spots: p.spots,
            weightLb: p.weightLb,
            despatchNos: p.stops.map((s) => s.despatchNo),
            tripNo: tripNos[i] ?? null,
          })),
          notPlanned: result.notPlanned.map((n) => ({ despatchNo: n.id, reason: n.reason })),
        };
      });

      return TripService.of({
        board,
        get,
        create,
        update,
        setStops,
        setStatus,
        setCalled,
        remove,
        plan,
      });
    }),
  );
}
