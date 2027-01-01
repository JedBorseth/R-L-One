import { PO_SEND_STATE } from "../purchasing/sendState.ts";
import { ON_OUR_TRUCK } from "../shared/ourTruck.ts";
import { cameBackSql } from "../transport/stopDeliveries.ts";
import { ARRIVAL, ARRIVAL_JOINS, ARRIVED_ON, SUPPLIER_DELIVERED } from "./onTime.ts";

/**
 * Of `da`, a row of `direct_arrivals` not all arrived: what its supplier's PO waits for, as a
 * `NotDeliveredYet` kind. Null when the PO is closed with some of it received: that came short.
 */
export const SUPPLIER_WAITS = `
  (CASE WHEN da.po_no IS NULL THEN 'supplier_cancelled'
        WHEN da.received THEN CASE WHEN NOT da.closed THEN 'supplier_part' END
        WHEN da.closed THEN 'supplier_unrecorded'
        WHEN (SELECT ${PO_SEND_STATE} FROM purchase_orders po
              WHERE po.po_no = da.po_no) = 'not_sent' THEN 'supplier_not_sent'
        ELSE 'supplier_waiting' END)`;

/**
 * `NotOnTimeWhy` of BOL line `dl` of BOL `d`, by the rule in `onTime.ts`: a value to select, and
 * only for a line that is late or not delivered.
 */
export const WHY_NOT_ON_TIME = `
  (SELECT json_build_object(
     'despatchNo', d.despatch_no,
     'kind', CASE
       WHEN d.status = 'cancelled' THEN 'cancelled'
       WHEN got.outcome = 'refused' THEN 'refused'
       WHEN a.arrival = 'refused' THEN 'returned'
       WHEN a.arrival = 'arrived' THEN
         CASE WHEN got.despatch_no IS NOT NULL OR ${SUPPLIER_DELIVERED} THEN 'arrived'
              WHEN signed.at IS NOT NULL THEN 'signed'
              ELSE 'shipped' END
       WHEN on_trip.status = 'planned' THEN 'trip_planned'
       WHEN on_trip.status = 'dispatched' THEN 'trip_out'
       WHEN on_trip.status = 'done' THEN 'trip_unrecorded'
       WHEN dl.drop_ship THEN coalesce(supplier.waits, 'supplier_waiting')
       WHEN ${ON_OUR_TRUCK("d")} THEN 'no_trip'
       WHEN d.delivery_method = 'pickup' THEN 'pickup'
       ELSE 'carrier' END,
     'note', CASE WHEN got.outcome = 'refused' THEN got.note
                  WHEN got.despatch_no IS NULL
                    THEN (SELECT cb.note FROM ${cameBackSql("d.despatch_no")} cb) END,
     'on', CASE WHEN a.arrival = 'arrived' THEN ${ARRIVED_ON}
                ELSE coalesce(on_trip.trip_date, d.despatch_date) END,
     'tripNo', on_trip.trip_no, 'poNo', supplier.po_no)
   FROM (SELECT 1) one
   ${ARRIVAL_JOINS}
   CROSS JOIN LATERAL (SELECT ${ARRIVAL} AS arrival) a
   LEFT JOIN LATERAL (
     SELECT da.po_no, ${SUPPLIER_WAITS} AS waits
     FROM direct_arrivals(d.despatch_no) da
     WHERE dl.drop_ship AND da.despatch_line_id = dl.id
   ) supplier ON true)`;
