import { DRIVER_CHANGE_MINUTES, LEFT_LOADS_DAYS, LeftFromDay } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { ON_OUR_TRUCK } from "../shared/ourTruck.ts";
import { offTripSql, signedAtSql } from "./stopDeliveries.ts";

const decodeLeft = Schema.decodeUnknownEffect(Schema.Array(LeftFromDay));

/**
 * What the days before `today` left behind (docs/transport.md, "Left from earlier days"), latest
 * first. A BOL that came back or was taken off a trip is not counted: today has it waiting.
 */
export const leftBefore = (sql: SqlClient.SqlClient, today: string) =>
  sql`
    SELECT q.date::text AS date, sum(q.loads)::int AS loads, sum(q.out)::int AS "tripsOut"
    FROM (
      SELECT d.despatch_date AS date, 1 AS loads, 0 AS out
      FROM despatch_notes d
      WHERE d.status = 'confirmed' AND ${sql.literal(ON_OUR_TRUCK("d"))}
        AND d.despatch_date < ${today}::date
        AND d.despatch_date >= ${today}::date - ${LEFT_LOADS_DAYS}::int
        AND NOT EXISTS (SELECT 1 FROM trip_stops ts WHERE ts.despatch_no = d.despatch_no)
        AND NOT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
        AND NOT EXISTS (SELECT 1 FROM delivery_history h
                        WHERE h.despatch_no = d.despatch_no AND h.replaced_at IS NULL)
        AND NOT ${sql.literal(offTripSql("d"))}
        AND ${sql.literal(signedAtSql("d"))} IS NULL
      UNION ALL
      SELECT r.trip_date, 0, 1 FROM trips r
      WHERE r.kind = 'delivery' AND r.status = 'dispatched' AND r.trip_date < ${today}::date
    ) q
    GROUP BY q.date
    ORDER BY q.date DESC
  `.pipe(Effect.flatMap(decodeLeft), Effect.orDie, Effect.withSpan("leftBefore"));

/**
 * The trips `r` a driver has to make on `date`. When that is `today`, those of earlier days still
 * out as well, and those done so lately that the driver may still change what they recorded: a
 * load on the truck at midnight is still on it after.
 */
export const tripsToDrive = (sql: SqlClient.SqlClient, date: string, today: string) =>
  date === today
    ? sql`
        (r.trip_date = ${date}::date
         OR (r.trip_date < ${date}::date
             AND (r.status = 'dispatched'
                  OR (r.status = 'done'
                      AND r.done_at > now() - make_interval(mins => ${DRIVER_CHANGE_MINUTES}::int)))))`
    : sql`r.trip_date = ${date}::date`;
