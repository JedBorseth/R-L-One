import { BUSINESS_TIME_ZONE } from "@rl-one/domain";
import { offTripSql } from "../transport/stopDeliveries.ts";

/*
 * When a shipment got to its customer, for "on time" (docs/sales.md, "On time"): the one rule
 * behind BOLs > By shipped line, its counts and the dashboard's tile. It is judged by the day the
 * goods were accepted, not the day they left: a load refused, brought back or still on its way was
 * not on time.
 */

/** What `ARRIVED` and the rest read, joined to BOL `d` (`despatch_notes`). One row a BOL. */
export const ARRIVAL_JOINS = `
  LEFT JOIN stop_deliveries got ON got.despatch_no = d.despatch_no
  LEFT JOIN trip_stops on_stop
    ON on_stop.despatch_no = d.despatch_no AND on_stop.not_delivered_id IS NULL
  LEFT JOIN trips on_trip ON on_trip.trip_no = on_stop.trip_no`;

/** Of BOL line `dl`, shipped direct: its row of `direct_arrivals`, one column of it. */
const direct = (column: string) => `
  (SELECT ${column} FROM direct_arrivals(dl.despatch_no) da WHERE da.despatch_line_id = dl.id)`;

/**
 * How BOL line `dl` of BOL `d` stands: `refused` (or it came back and was returned), `open` while
 * it is still to be delivered as far as anyone recorded, else `arrived`. A carrier's load, a pickup
 * or one on no trip that nobody recorded a delivery of counts as arrived the day it left.
 */
export const ARRIVAL = `
  (CASE
     WHEN got.outcome = 'refused' THEN 'refused'
     WHEN got.despatch_no IS NOT NULL THEN 'arrived'
     WHEN EXISTS (SELECT 1 FROM delivery_history gh
                  WHERE gh.despatch_no = d.despatch_no AND gh.replaced_at IS NULL)
       THEN CASE WHEN EXISTS (SELECT 1 FROM customer_return_lines grl
                              JOIN customer_returns gr ON gr.id = grl.return_id
                              WHERE grl.despatch_line_id = dl.id AND gr.cancelled_at IS NULL)
                 THEN 'refused' ELSE 'open' END
     WHEN on_trip.status IN ('planned', 'dispatched') OR ${offTripSql("d")} THEN 'open'
     WHEN dl.drop_ship AND ${direct("da.po_no IS NOT NULL AND da.arrived < da.shipped AND NOT da.closed")}
       THEN 'open'
     ELSE 'arrived' END)`;

/** The day BOL line `dl` arrived; of one still open, today or its trip's day, the soonest it can. */
export const ARRIVED_ON = `
  (CASE
     WHEN got.despatch_no IS NOT NULL
       THEN (got.captured_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date
     WHEN ${ARRIVAL} = 'open' THEN greatest(d.despatch_date, current_date, on_trip.trip_date)
     WHEN dl.drop_ship THEN coalesce(${direct("da.received_on")}, d.despatch_date)
     ELSE d.despatch_date END)`;

/** Its `DespatchTiming` against `due`, a date expression. One still open is late once due. */
export const SHIPMENT_TIMING = (due: string) => `
  (CASE WHEN ${ARRIVAL} = 'refused' THEN 'not_delivered'
        WHEN ${ARRIVED_ON} > ${due} THEN 'late'
        WHEN ${ARRIVAL} = 'open' THEN 'not_delivered'
        WHEN ${ARRIVED_ON} < ${due} THEN 'early'
        ELSE 'on_time' END)`;
