import { RETURN_TO_CREDIT } from "../despatch/returnsToCredit.ts";
import { PO_SEND_STATE } from "../purchasing/sendState.ts";
import { ON_OUR_TRUCK } from "../shared/ourTruck.ts";
import { cameBackSql } from "./stopDeliveries.ts";

/**
 * Deliveries with a problem (docs/transport.md): the one definition behind the queue, the BOL
 * list and page, and the invoice's warning.
 */

/** BOL `d`'s returns nobody has credited, nor said need no credit. */
const RETURNS_TO_CREDIT = `
  ARRAY(SELECT cr.id FROM customer_returns cr
        WHERE cr.despatch_no = d.despatch_no AND ${RETURN_TO_CREDIT("cr")} ORDER BY cr.id)`;

/** BOL `d` has goods back on a return that stands. */
const RETURNED = `
  EXISTS (SELECT 1 FROM customer_returns cr
          WHERE cr.despatch_no = d.despatch_no AND cr.cancelled_at IS NULL)`;

/** BOL `d`'s invoice was credited since. A credit from before the delivery was for something else. */
const CREDITED = `
  EXISTS (SELECT 1 FROM invoices bi JOIN invoices cn ON cn.credited_invoice_id = bi.id
          WHERE bi.despatch_no = d.despatch_no AND cn.status <> 'void'
            AND cn.created_at >= o.captured_at)`;

/** BOL `d`'s invoice was lowered since: it bills less of a line of goods than it did then. */
const BILLED_LESS = `
  EXISTS (SELECT 1 FROM invoices bi
          JOIN invoice_amendments ba ON ba.invoice_id = bi.id AND ba.field = 'quantity'
          JOIN invoice_lines bl ON bl.id = ba.invoice_line_id AND NOT bl.is_charge
          WHERE bi.despatch_no = d.despatch_no AND bi.status <> 'void'
            AND ba.amended_at >= o.captured_at AND bl.quantity < ba.old_value::numeric)`;

/**
 * Nobody accepted BOL `d`'s load, and its invoice still bills some of it once its credits are
 * taken off: the pallets, usually. A return marked as needing no credit settles it as it stands;
 * one whose goods came off the invoice does not, as nobody has said the rest stays billed.
 */
const STILL_BILLED = `
  (o.outcome IN ('refused', 'not_delivered')
   AND NOT EXISTS (SELECT 1 FROM customer_returns cr
                   WHERE cr.despatch_no = d.despatch_no AND cr.cancelled_at IS NULL
                     AND cr.no_credit_at IS NOT NULL AND cr.taken_off_invoice_id IS NULL)
   AND EXISTS (SELECT 1 FROM invoices bi
               WHERE bi.despatch_no = d.despatch_no AND bi.status <> 'void'
                 AND bi.goods_total > (SELECT coalesce(sum(cn.goods_total), 0) FROM invoices cn
                                       WHERE cn.credited_invoice_id = bi.id
                                         AND cn.status <> 'void')))`;

/**
 * Why BOL `d`'s problem is dealt with, null while it is open. Joined as `p` (`PROBLEM`). A return
 * deals with it once it is credited or marked as needing no credit, not when it is recorded.
 */
const HANDLED = `
  CASE WHEN cardinality(${RETURNS_TO_CREDIT}) > 0 THEN NULL
       WHEN ${STILL_BILLED} THEN CASE WHEN pr.despatch_no IS NOT NULL THEN 'no_action' END
       WHEN ${RETURNED} THEN 'return'
       WHEN ${CREDITED} THEN 'credit'
       WHEN ${BILLED_LESS} THEN 'invoice'
       WHEN pr.despatch_no IS NOT NULL THEN 'no_action'
  END`;

/**
 * BOL `d` shipped goods straight from the supplier, whose PO is closed with less received than
 * that: short by what never came, as if it had been counted at the door. Our own record of the
 * delivery, when there is one, says it instead.
 */
const SUPPLIER_SHORT = `
  (SELECT 'short' AS outcome,
          string_agg('Supplier sent ' || trim_scale(da.arrived) || ' of ' || trim_scale(da.shipped)
                     || ' on PO ' || da.po_no, '; ' ORDER BY da.despatch_line_id) AS note,
          min(da.first_at) AS captured_at,
          jsonb_agg(jsonb_build_object('despatchLineId', da.despatch_line_id,
                                       'delivered', da.arrived::float8)
                    ORDER BY da.despatch_line_id) AS short_lines
   FROM direct_arrivals(d.despatch_no) da
   WHERE da.received AND da.closed AND da.arrived < da.shipped
     AND NOT EXISTS (SELECT 1 FROM stop_deliveries ds WHERE ds.despatch_no = d.despatch_no)
     AND NOT EXISTS (SELECT 1 FROM ${cameBackSql("d.despatch_no")} dcb)
   HAVING count(*) > 0)`;

/**
 * What went wrong with the delivery of BOL `d` (`despatch_notes d` in scope), as a FROM item of
 * at most one row: `outcome`, `note`, `captured_at`, the lines counted short, `handled` (null
 * while open), the returns still to credit, whether the invoice still bills a load that was partly
 * credited, and the resolution. No row for one that went well. A load that came back on our own truck is left to
 * the delivery board, where it waits for another trip.
 */
export const DELIVERY_PROBLEM = `
  (SELECT o.outcome, o.note, o.captured_at, o.short_lines, ${HANDLED} AS handled,
          ${RETURNS_TO_CREDIT} AS returns_to_credit,
          (${STILL_BILLED} AND (${RETURNED} OR ${CREDITED} OR ${BILLED_LESS})) AS still_billed,
          pr.note AS resolved_note, pr.resolved_by, pr.resolved_at
   FROM (
     SELECT s.outcome, s.note, s.captured_at, s.short_lines FROM stop_deliveries s
     WHERE s.despatch_no = d.despatch_no AND s.outcome <> 'delivered'
     UNION ALL
     SELECT cb.outcome, cb.note, cb.captured_at, cb.short_lines
     FROM ${cameBackSql("d.despatch_no")} cb
     WHERE NOT ${ON_OUR_TRUCK("d")}
     UNION ALL
     SELECT ss.outcome, ss.note, ss.captured_at, ss.short_lines FROM ${SUPPLIER_SHORT} ss
   ) o
   LEFT JOIN delivery_problem_resolutions pr ON pr.despatch_no = d.despatch_no
   WHERE d.status = 'confirmed')`;

/** Whether BOL `d` has a delivery problem nobody has dealt with. */
export const OPEN_PROBLEM = `
  EXISTS (SELECT 1 FROM ${DELIVERY_PROBLEM} op WHERE op.handled IS NULL)`;

/** `DespatchSummary.deliveryProblem` of BOL `d`. */
export const DELIVERY_PROBLEM_JSON = `
  (SELECT json_build_object(
     'outcome', dp.outcome, 'note', dp.note, 'capturedAt', dp.captured_at,
     'handled', dp.handled, 'returnsToCredit', to_json(dp.returns_to_credit),
     'stillBilled', dp.still_billed,
     'resolution', CASE WHEN dp.handled = 'no_action' THEN json_build_object(
       'note', dp.resolved_note, 'at', dp.resolved_at,
       'by', (SELECT ru.name FROM auth_user ru WHERE ru.id = dp.resolved_by)) END)
   FROM ${DELIVERY_PROBLEM} dp)`;

/**
 * BOL `d` came back on our own truck and is still to go again. No problem for the queue, as it
 * waits on the delivery board for another trip, but its invoice bills goods nobody has: whoever
 * issues it must see that. Settled like any other once it is delivered, returned or credited.
 */
const WAITS_TO_GO_AGAIN = `
  (SELECT o.outcome, o.note, o.short_lines
   FROM ${cameBackSql("d.despatch_no")} o
   LEFT JOIN delivery_problem_resolutions pr ON pr.despatch_no = d.despatch_no
   WHERE d.status = 'confirmed' AND ${ON_OUR_TRUCK("d")} AND ${HANDLED} IS NULL)`;

/**
 * What went wrong with BOL `d` that nobody has dealt with, a load waiting to go again included, as
 * a FROM item of at most one row: `outcome`, `note`, `short_lines`, `goes_again`.
 */
const UNSETTLED = `
  (SELECT q.outcome, q.note, q.short_lines, false AS goes_again
   FROM ${DELIVERY_PROBLEM} q WHERE q.handled IS NULL
   UNION ALL
   SELECT w.outcome, w.note, w.short_lines, true FROM ${WAITS_TO_GO_AGAIN} w)`;

/** `InvoiceSummary.deliveryProblem` of invoice `i`: only while it is open. */
export const INVOICE_PROBLEM_JSON = `
  CASE WHEN i.type = 'invoice' AND i.status <> 'void' AND i.despatch_no IS NOT NULL THEN (
    SELECT jsonb_build_object('despatchNo', d.despatch_no, 'outcome', dp.outcome, 'note', dp.note,
                              'shortLines', dp.short_lines)
           || CASE WHEN dp.goes_again THEN '{"goesAgain": true}'::jsonb ELSE '{}'::jsonb END
    FROM despatch_notes d CROSS JOIN LATERAL ${UNSETTLED} dp
    WHERE d.despatch_no = i.despatch_no
  ) END`;

/**
 * `InvoiceSummary.notDelivered` of pending invoice `i`: its BOL's goods are not known to have
 * arrived, and no delivery problem says why. Goods shipped direct first: those are billed though a
 * supplier may never have sent them.
 */
export const INVOICE_NOT_DELIVERED_JSON = `
  CASE WHEN i.type = 'invoice' AND i.status = 'pending' AND i.despatch_no IS NOT NULL THEN (
    SELECT json_build_object(
      'kind', w.kind, 'despatchNo', d.despatch_no, 'poNo', w.po_no, 'tripNo', w.trip_no,
      'arrived', CASE WHEN w.kind = 'supplier_part' THEN (
        SELECT json_agg(json_build_object('despatchLineId', pa.despatch_line_id,
                                          'delivered', pa.arrived::float8)
                        ORDER BY pa.despatch_line_id)
        FROM direct_arrivals(d.despatch_no) pa WHERE pa.arrived < pa.shipped
      ) ELSE '[]'::json END)
    FROM despatch_notes d
    LEFT JOIN trip_stops ts ON ts.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL
    LEFT JOIN trips t ON t.trip_no = ts.trip_no
    CROSS JOIN LATERAL (
      SELECT v.kind, v.po_no, NULL::int AS trip_no, v.rank
      FROM (
        SELECT da.po_no,
               CASE WHEN da.po_no IS NULL THEN 'supplier_cancelled'
                    WHEN da.received THEN CASE WHEN NOT da.closed THEN 'supplier_part' END
                    WHEN da.closed THEN 'supplier_unrecorded'
                    WHEN (SELECT ${PO_SEND_STATE} FROM purchase_orders po
                          WHERE po.po_no = da.po_no) = 'not_sent' THEN 'supplier_not_sent'
                    ELSE 'supplier_waiting' END AS kind,
               CASE WHEN da.po_no IS NULL THEN 1 WHEN da.received THEN 3 ELSE 2 END AS rank
        FROM direct_arrivals(d.despatch_no) da WHERE da.arrived < da.shipped
      ) v
      WHERE v.kind IS NOT NULL
      UNION ALL
      SELECT CASE WHEN d.delivery_method = 'pickup' THEN 'pickup'
                  WHEN d.delivery_method = 'carrier' THEN 'carrier'
                  WHEN t.status = 'planned' THEN 'trip_planned'
                  WHEN t.status = 'dispatched' THEN 'trip_out'
                  WHEN t.status = 'done' THEN 'trip_unrecorded'
                  ELSE 'no_trip' END, NULL, t.trip_no, 4
      WHERE EXISTS (SELECT 1 FROM despatch_lines ol
                    WHERE ol.despatch_no = d.despatch_no AND NOT ol.drop_ship)
      ORDER BY rank, po_no LIMIT 1
    ) w
    WHERE d.despatch_no = i.despatch_no AND d.status = 'confirmed'
      AND NOT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
      AND NOT EXISTS (SELECT 1 FROM ${UNSETTLED} u)
      AND (w.kind = 'supplier_part'
           OR (d.proof_on_file_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM despatch_proofs p
                               WHERE p.despatch_no = d.despatch_no)))
  ) END`;

/**
 * What the order `orderNo` names shipped that its customer did not get, a row per BOL line (`OrderUndelivered`):
 * loads short, refused or not delivered that nobody has dealt with. A line counted short is out by
 * what did not arrive (null when nobody counted), any other by all of it; goods returned to ship
 * again are the order's to ship once more, so they are not counted twice.
 */
export const orderUndelivered = (orderNo: string) => `
  SELECT u.* FROM (
    SELECT d.despatch_no AS "despatchNo", dl.sales_order_line_id AS "salesOrderLineId",
           dp.outcome, dl.quantity::float8 AS shipped,
           CASE WHEN dp.outcome = 'short' AND jsonb_array_length(dp.short_lines) = 0 THEN NULL
                ELSE greatest(
                  dl.quantity
                  - CASE WHEN dp.outcome = 'short'
                         THEN coalesce((SELECT (s ->> 'delivered')::numeric
                                        FROM jsonb_array_elements(dp.short_lines) s
                                        WHERE (s ->> 'despatchLineId')::int = dl.id), dl.quantity)
                         ELSE 0 END
                  - coalesce((SELECT sum(rl.quantity) FROM customer_return_lines rl
                              JOIN customer_returns cr ON cr.id = rl.return_id
                              WHERE rl.despatch_line_id = dl.id AND cr.reopen_lines
                                AND cr.cancelled_at IS NULL), 0), 0)
           END::float8 AS missing
    FROM despatch_lines dl
    JOIN sales_order_lines ul ON ul.id = dl.sales_order_line_id
    JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
    CROSS JOIN LATERAL ${UNSETTLED} dp
    WHERE ul.order_no = ${orderNo} AND dp.outcome IN ('short', 'refused', 'not_delivered')
  ) u
  WHERE u.missing IS NULL OR u.missing > 0`;
