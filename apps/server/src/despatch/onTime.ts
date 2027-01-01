import { BUSINESS_TIME_ZONE } from "@rl-one/domain";
import { ORDER_IMPORT_USER_ID } from "../orderline-import/importUser.ts";
import { signedAtSql } from "../transport/stopDeliveries.ts";

/*
 * When a shipment got to its customer, for "on time" (docs/sales.md, "On time"): the one rule
 * behind BOLs > By shipped line, its counts and the dashboard's tile. It is judged by the day the
 * goods were accepted, and only once somebody recorded that they were: a load waiting for a trip,
 * on our truck, not collected, refused or brought back is not on time. Nobody tells us when a
 * carrier's truck arrives, so its load counts for the day the carrier took it.
 */

const dateOf = (at: string) => `(${at} AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`;

/** What `ARRIVAL` and the rest read, joined to BOL `d` (`despatch_notes`). One row a BOL. */
export const ARRIVAL_JOINS = `
  LEFT JOIN stop_deliveries got ON got.despatch_no = d.despatch_no
  LEFT JOIN trip_stops on_stop
    ON on_stop.despatch_no = d.despatch_no AND on_stop.not_delivered_id IS NULL
  LEFT JOIN trips on_trip ON on_trip.trip_no = on_stop.trip_no
  CROSS JOIN LATERAL (
    SELECT ${signedAtSql("d")} AS at,
           (SELECT max(tr.captured_at) FROM delivery_history tr
            WHERE tr.despatch_no = d.despatch_no AND tr.replaced_at IS NULL) AS came_back_at
  ) signed`;

/** Of BOL line `dl`, shipped direct: its row of `direct_arrivals`, one column of it. */
const direct = (column: string) => `
  (SELECT ${column} FROM direct_arrivals(dl.despatch_no) da WHERE da.despatch_line_id = dl.id)`;

/** The supplier delivered BOL line `dl`, or as much of it as is to come. */
export const SUPPLIER_DELIVERED = `
  (dl.drop_ship
   AND coalesce(${direct("da.arrived > 0 AND (da.arrived >= da.shipped OR da.closed)")}, false))`;

/**
 * How BOL line `dl` of BOL `d` stands: `refused` (or it came back and was returned, or the BOL was
 * cancelled), `arrived` once a delivery, a signed copy or the supplier's delivery is recorded, else
 * `open`. With nothing recorded, a carrier's load arrived the day it left, once that day has come;
 * so did one from before RL One, whose deliveries nobody recorded.
 */
export const ARRIVAL = `
  (CASE
     WHEN d.status = 'cancelled' OR got.outcome = 'refused' THEN 'refused'
     WHEN got.despatch_no IS NOT NULL OR signed.at IS NOT NULL THEN 'arrived'
     WHEN signed.came_back_at IS NOT NULL
       THEN CASE WHEN EXISTS (SELECT 1 FROM customer_return_lines grl
                              JOIN customer_returns gr ON gr.id = grl.return_id
                              WHERE grl.despatch_line_id = dl.id AND gr.cancelled_at IS NULL)
                 THEN 'refused' ELSE 'open' END
     WHEN ${SUPPLIER_DELIVERED} THEN 'arrived'
     WHEN ((d.delivery_method = 'carrier' AND NOT dl.drop_ship)
           OR d.created_by = '${ORDER_IMPORT_USER_ID}')
          AND on_trip.trip_no IS NULL AND d.despatch_date <= current_date THEN 'arrived'
     ELSE 'open' END)`;

/**
 * The day BOL line `dl` arrived: of one only signed for, the day it left, or that day when it was
 * signed for sooner; of one still open, today or its ship or trip day, the soonest it can.
 */
export const ARRIVED_ON = `
  (CASE
     WHEN got.despatch_no IS NOT NULL THEN ${dateOf("got.captured_at")}
     WHEN ${ARRIVAL} = 'open' THEN greatest(d.despatch_date, current_date, on_trip.trip_date)
     WHEN ${SUPPLIER_DELIVERED} THEN ${direct("da.received_on")}
     WHEN signed.at IS NOT NULL
       THEN least(${dateOf("signed.at")},
                  greatest(coalesce(on_trip.trip_date, d.despatch_date),
                           ${dateOf("signed.came_back_at")}))
     ELSE d.despatch_date END)`;

/** Its `DespatchTiming` against `due`, a date expression. One still open is late once due. */
export const SHIPMENT_TIMING = (due: string) => `
  (CASE WHEN ${ARRIVAL} = 'refused' THEN 'not_delivered'
        WHEN ${ARRIVED_ON} > ${due} THEN 'late'
        WHEN ${ARRIVAL} = 'open' THEN 'not_delivered'
        WHEN ${ARRIVED_ON} < ${due} THEN 'early'
        ELSE 'on_time' END)`;
