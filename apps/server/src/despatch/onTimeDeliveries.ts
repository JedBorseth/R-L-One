import type { IsoDate } from "@rl-one/domain";
import type * as SqlClient from "effect/sql/SqlClient";
import { outstandingDeliveries, shipmentPromisedOn } from "../sales/deliveries.ts";
import { ARRIVAL, ARRIVAL_JOINS, ARRIVED_ON } from "./onTime.ts";

/**
 * The last day on-time shipping counts when asked for the days up to `to`: today at most, and today
 * when no last day is given. What is due after today is neither on time nor late yet.
 */
export const countedTo = (sql: SqlClient.SqlClient, to?: IsoDate) =>
  to === undefined ? sql`current_date` : sql`least(${to}::date, current_date)`;

/**
 * How many of `judged j` were late before `from` and still have some to ship, as the domain's
 * `carriedOver` tells it of one.
 */
export const carriedOverCount = (sql: SqlClient.SqlClient, from: IsoDate) =>
  sql`(count(*) FILTER (WHERE j.result = 'not_shipped' AND j.due_on < ${from}::date))::int`;

/**
 * The deliveries on-time shipping counts for the days `since` to `to` (`countedTo`), as CTEs ending
 * with `judged`: an order line, or one instalment of it, once, with its `result` (`OnTimeResult`).
 * The dashboard's figure and the share on BOLs > By shipped line count them and the On-time
 * shipping report lists them, so the three are the same. `why_line_id` is the BOL line that decided
 * one shipped: the last to arrive, or to come. A period that starts later is the rows `last_on` is
 * in, and every `not_shipped` one.
 */
export const onTimeDeliveries = (sql: SqlClient.SqlClient, since: IsoDate, to?: IsoDate) => {
  const asOf = countedTo(sql, to);
  return sql`
  recent AS (
    -- Order lines with a despatch since the period's start: the only ones whose latest despatch
    -- can fall in it, read through the despatch date index.
    SELECT DISTINCT dl.sales_order_line_id AS id
    FROM despatch_notes d
    JOIN despatch_lines dl ON dl.despatch_no = d.despatch_no
    WHERE d.status <> 'cancelled'
      AND d.despatch_date >= ${since}::date AND d.despatch_date <= ${asOf}
  ),
  deliveries AS (
    -- An order line, or an instalment of one, at its latest despatch up to asOf: on time
    -- when the last of it arrived by the day it was due. One still on its way counts once
    -- that day has passed.
    SELECT x.sales_order_line_id AS line_id, x.call_off_id, min(x.due_on) AS due_on,
           max(x.despatch_date) AS last_on,
           (array_agg(x.despatch_no ORDER BY x.despatch_date DESC, x.despatch_no DESC))[1]
             AS despatch_no,
           (array_agg(x.id ORDER BY x.arrival <> 'refused' DESC, x.arrived_on DESC,
                                    x.arrival = 'open' DESC, x.despatch_no DESC))[1]
             AS why_line_id,
           max(x.arrived_on) FILTER (WHERE x.arrival <> 'refused') AS arrived_on,
           bool_or(x.arrival = 'open') AS on_its_way,
           coalesce(max(x.arrived_on) FILTER (WHERE x.arrival = 'arrived') <= min(x.due_on)
                    AND NOT bool_or(x.arrival = 'open'), false) AS on_time
    FROM (
      SELECT dl.id, dl.sales_order_line_id, dl.call_off_id, d.despatch_no, d.despatch_date,
             ${sql.literal(ARRIVAL)} AS arrival, ${sql.literal(ARRIVED_ON)} AS arrived_on,
             ${sql.literal(shipmentPromisedOn("l", "co"))} AS due_on
      FROM recent r
      JOIN despatch_lines dl ON dl.sales_order_line_id = r.id
      JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
      JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
      LEFT JOIN sales_order_call_offs co ON co.id = dl.call_off_id
      ${sql.literal(ARRIVAL_JOINS)}
      WHERE d.status <> 'cancelled' AND d.despatch_date <= ${asOf}
    ) x
    GROUP BY x.sales_order_line_id, x.call_off_id
    HAVING max(x.despatch_date) >= ${since}::date
      AND NOT (bool_or(x.arrival = 'open') AND max(x.arrived_on) <= min(x.due_on))
  ),
  overdue AS (
    -- Late now with some still to ship, as the late order lines count them.
    SELECT l.id AS line_id, d.call_off_id, d.due_on, d.quantity
    FROM sales_order_lines l
    JOIN sales_orders so ON so.order_no = l.order_no
    CROSS JOIN LATERAL (${sql.literal(outstandingDeliveries("l"))}) d
    WHERE l.status = 'open' AND so.status = 'open' AND l.quantity > l.despatched_qty
      AND d.due_on < ${asOf}
  ),
  judged AS (
    SELECT s.line_id, s.call_off_id, s.due_on, s.last_on, s.despatch_no, s.arrived_on,
           s.on_its_way, s.why_line_id, 0::numeric AS to_ship,
           CASE WHEN s.on_time THEN 'on_time'
                WHEN s.arrived_on IS NULL THEN 'not_delivered'
                ELSE 'late' END AS result
    FROM deliveries s
    -- One part shipped and late with the rest is late, once.
    WHERE NOT EXISTS (SELECT 1 FROM overdue o
                      WHERE o.line_id = s.line_id
                        AND o.call_off_id IS NOT DISTINCT FROM s.call_off_id)
    UNION ALL
    SELECT o.line_id, o.call_off_id, o.due_on, NULL, NULL, NULL, false, NULL, o.quantity, 'not_shipped'
    FROM overdue o
  )`;
};
