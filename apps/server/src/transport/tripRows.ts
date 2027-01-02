import {
  type CreateTripPayload,
  IsoDate,
  type ListTripsPayload,
  TripStatus,
  type Truck,
  tripLabel,
  type UpdateTripPayload,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import { ifGiven, onlyGiven } from "../shared/given.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import type { Sequences } from "../shared/Sequences.ts";
import { STOP_DONE } from "./stopDeliveries.ts";

/** What delivery trips (`TripService`) and collection trips (`CollectionTripService`) share. */

export const TripRow = Schema.Struct({
  tripNo: Schema.Int,
  kind: Schema.Literals(["delivery", "collection"]),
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
export type TripRow = typeof TripRow.Type;
const readTrips = rowsAs(TripRow);

const TRIP_SELECT = `
  SELECT r.trip_no AS "tripNo", r.kind, r.trip_date::text AS "tripDate", r.status,
         r.truck_code AS "truckCode", t.name AS "truckName", t.floor_spots AS "floorSpots",
         t.stack_high AS "stackHigh", t.tail_lift AS "tailLift",
         t.short_vehicle AS "shortVehicle", t.max_weight_lb::float8 AS "maxWeightLb",
         r.driver_code AS "driverCode", dr.name AS "driverName", r.depart_at AS "departAt",
         r.notes, r.dispatched_at AS "dispatchedAt", r.done_at AS "doneAt"
  FROM trips r
  JOIN trucks t ON t.code = r.truck_code
  LEFT JOIN drivers dr ON dr.code = r.driver_code`;

/** `any`: a delivery trip too, for its collection stops. */
export type TripKind = "delivery" | "collection" | "any";

export const tripRows = (
  sql: SqlClient.SqlClient,
  kind: TripKind,
  where: Statement.Fragment,
  lock = false,
) =>
  sql`
    ${sql.literal(TRIP_SELECT)}
    WHERE ${sql.literal(kind === "any" ? "true" : `r.kind = '${kind}'`)} AND ${where}
    ORDER BY r.trip_date, r.depart_at NULLS FIRST, r.trip_no
    ${lock ? sql`FOR UPDATE OF r` : sql``}
  `.pipe(readTrips);

export const tripState = (tripNo: number, message: string) =>
  invalidState("Trip", tripLabel(tripNo), message);

export const noTrip = (kind: TripKind, tripNo: number) =>
  notFound(kind === "delivery" ? "Trip" : "Collection trip", tripLabel(tripNo));

export const lockTrip = Effect.fn("lockTrip")(function* (
  sql: SqlClient.SqlClient,
  kind: TripKind,
  tripNo: number,
) {
  const [row] = yield* tripRows(sql, kind, sql`r.trip_no = ${tripNo}`, true);
  return row ?? (yield* noTrip(kind, tripNo));
});

/** `lockTrip` for a change only a planned trip takes: `doing` says what, to word the refusal. */
export const lockPlanned = Effect.fn("lockPlanned")(function* (
  sql: SqlClient.SqlClient,
  kind: TripKind,
  tripNo: number,
  doing: string,
) {
  const row = yield* lockTrip(sql, kind, tripNo);
  if (row.status !== "planned")
    return yield* tripState(tripNo, `The trip has left: put it back to planned to ${doing}`);
  return row;
});

/** The numbers of the trips `input` lists, latest first. */
export const listedTripNos = (
  sql: SqlClient.SqlClient,
  kind: TripKind,
  input: ListTripsPayload & PageBounds,
  limit: number,
) =>
  sql`
    SELECT r.trip_no AS "tripNo" FROM trips r
    WHERE ${sql.and([
      sql`r.kind = ${sql.literal(`'${kind}'`)}`,
      ...ifGiven(input.from, (from) => sql`r.trip_date >= ${from}::date`),
      ...ifGiven(input.to, (to) => sql`r.trip_date <= ${to}::date`),
      ...ifGiven(input.status, (status) =>
        status === "outstanding"
          ? sql`r.status IN ('planned', 'dispatched')`
          : sql`r.status = ${status}`,
      ),
      ...ifGiven(input.truckCode, (code) => sql`r.truck_code = ${code}`),
      ...ifGiven(input.driverCode, (code) => sql`r.driver_code = ${code}`),
    ])}
    ORDER BY r.trip_date DESC, r.trip_no DESC
    LIMIT ${input.limit ?? limit} OFFSET ${input.offset ?? 0}
  `.pipe(
    rowsOf({ tripNo: Schema.Int }),
    Effect.map((rows) => rows.map((r) => r.tripNo)),
  );

/** A new trip, planned: the truck's usual driver drives it unless `trip` says who, or nobody. */
export const insertTrip = Effect.fn("insertTrip")(function* (
  sql: SqlClient.SqlClient,
  sequences: Sequences["Service"],
  kind: "delivery" | "collection",
  truck: Pick<Truck, "code" | "usualDriverCode">,
  trip: Pick<CreateTripPayload, "tripDate" | "driverCode" | "departAt" | "notes">,
) {
  const tripNo = yield* sequences.next("trip");
  const driverCode = trip.driverCode === undefined ? truck.usualDriverCode : trip.driverCode;
  yield* sql`
    INSERT INTO trips (trip_no, kind, trip_date, truck_code, driver_code, depart_at, notes,
                       created_by)
    VALUES (${tripNo}, ${kind}, ${trip.tripDate}::date, ${truck.code}, ${driverCode},
            ${trip.departAt ?? null}, ${trip.notes?.trim() ?? ""}, ${yield* actorId})
  `;
  return tripNo;
});

/** Its truck, driver, leaving time and notes: those given. */
export const updateTripHead = (sql: SqlClient.SqlClient, input: UpdateTripPayload) => {
  const columns = onlyGiven({
    truck_code: input.truckCode,
    driver_code: input.driverCode,
    depart_at: input.departAt,
    notes: input.notes?.trim(),
  });
  return Object.keys(columns).length === 0
    ? Effect.void
    : sql`
        UPDATE trips SET ${sql.update(columns)}, updated_at = now()
        WHERE trip_no = ${input.tripNo}
      `;
};

export const touchTrip = (sql: SqlClient.SqlClient, tripNo: number) =>
  sql`UPDATE trips SET updated_at = now() WHERE trip_no = ${tripNo}`;

const MOVES: Record<TripStatus, ReadonlyArray<TripStatus>> = {
  planned: ["dispatched"],
  dispatched: ["done", "planned"],
  done: ["dispatched"],
};

/** Refuses a status a trip can't go to from the one it has. */
export const checkMove = (row: TripRow, status: TripStatus) =>
  MOVES[row.status].includes(status)
    ? Effect.void
    : Effect.fail(tripState(row.tripNo, `A ${row.status} trip can't be marked ${status}`));

export const writeStatus = (sql: SqlClient.SqlClient, row: TripRow, status: TripStatus) =>
  sql`
    UPDATE trips
    SET status = ${status},
        dispatched_at = CASE WHEN ${status} = 'planned' THEN NULL
                             WHEN ${status} = 'dispatched' AND ${row.status} = 'planned'
                               THEN now()
                             ELSE dispatched_at END,
        done_at = CASE WHEN ${status} = 'done' THEN now() ELSE NULL END,
        updated_at = now()
    WHERE trip_no = ${row.tripNo}
  `;

/**
 * Something at one of the trip's stops was done, or undone. The first puts a planned trip on the
 * road; the last of its deliveries, collections and quick stops brings it home. A trip that is
 * done with something left goes back on the road only when `reopens`.
 */
export const settleTrip = Effect.fn("settleTrip")(function* (
  sql: SqlClient.SqlClient,
  tripNo: number,
  reopens: boolean,
) {
  const left = yield* sql`
    SELECT 1 FROM trip_stops ts WHERE ts.trip_no = ${tripNo} AND NOT ${sql.literal(STOP_DONE)}
    UNION ALL
    SELECT 1 FROM trip_collections WHERE trip_no = ${tripNo} AND collected_qty IS NULL
    UNION ALL
    SELECT 1 FROM trip_pickups
    WHERE trip_no = ${tripNo} AND kind <> 'collect' AND done_at IS NULL
    LIMIT 1
  `;
  const allDone = left.length === 0;
  yield* sql`
    UPDATE trips
    SET status = CASE WHEN ${allDone} THEN 'done'
                      WHEN ${reopens} OR status = 'planned' THEN 'dispatched'
                      ELSE status END,
        dispatched_at = coalesce(dispatched_at, now()),
        done_at = CASE WHEN ${allDone} THEN coalesce(done_at, now())
                       WHEN NOT ${reopens} THEN done_at END,
        updated_at = now()
    WHERE trip_no = ${tripNo}
  `;
});
