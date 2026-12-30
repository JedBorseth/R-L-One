import { RETURN_TO_CREDIT } from "../despatch/returnsToCredit.ts";
import { cameBackSql } from "./stopDeliveries.ts";

/**
 * Deliveries with a problem (docs/transport.md): the one definition behind the queue, the BOL
 * list and page, and the invoice's warning.
 */

/** BOL `d`'s returns nobody has credited, nor said need no credit. */
const RETURNS_TO_CREDIT = `
  ARRAY(SELECT cr.id FROM customer_returns cr
        WHERE cr.despatch_no = d.despatch_no AND ${RETURN_TO_CREDIT("cr")} ORDER BY cr.id)`;

/**
 * Why BOL `d`'s problem is dealt with, null while it is open. Joined as `p` (`PROBLEM`). A return
 * deals with it once it is credited or marked as needing no credit, not when it is recorded.
 */
const HANDLED = `
  CASE WHEN cardinality(${RETURNS_TO_CREDIT}) > 0 THEN NULL
       WHEN EXISTS (SELECT 1 FROM customer_returns cr
                    WHERE cr.despatch_no = d.despatch_no AND cr.cancelled_at IS NULL)
         THEN 'return'
       -- A credit raised before the delivery was for something else.
       WHEN EXISTS (SELECT 1 FROM invoices bi
                    JOIN invoices cn ON cn.credited_invoice_id = bi.id
                    WHERE bi.despatch_no = d.despatch_no AND cn.status <> 'void'
                      AND cn.created_at >= o.captured_at)
         THEN 'credit'
       WHEN pr.despatch_no IS NOT NULL THEN 'no_action'
  END`;

/**
 * What went wrong with the delivery of BOL `d` (`despatch_notes d` in scope), as a FROM item of
 * at most one row: `outcome`, `note`, `captured_at`, `handled` (null while open), the
 * returns still to credit and the resolution. No row for one that went well. A load that came back on our own truck is left to
 * the delivery board, where it waits for another trip.
 */
export const DELIVERY_PROBLEM = `
  (SELECT o.outcome, o.note, o.captured_at, ${HANDLED} AS handled,
          ${RETURNS_TO_CREDIT} AS returns_to_credit,
          pr.note AS resolved_note, pr.resolved_by, pr.resolved_at
   FROM (
     SELECT s.outcome, s.note, s.captured_at FROM stop_deliveries s
     WHERE s.despatch_no = d.despatch_no AND s.outcome <> 'delivered'
     UNION ALL
     SELECT cb.outcome, cb.note, cb.captured_at
     FROM ${cameBackSql("d.despatch_no")} cb
     WHERE d.delivery_method <> 'own_truck'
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
     'resolution', CASE WHEN dp.handled = 'no_action' THEN json_build_object(
       'note', dp.resolved_note, 'at', dp.resolved_at,
       'by', (SELECT ru.name FROM auth_user ru WHERE ru.id = dp.resolved_by)) END)
   FROM ${DELIVERY_PROBLEM} dp)`;

/** `InvoiceSummary.deliveryProblem` of invoice `i`: only while it is open. */
export const INVOICE_PROBLEM_JSON = `
  CASE WHEN i.type = 'invoice' AND i.status <> 'void' AND i.despatch_no IS NOT NULL THEN (
    SELECT json_build_object('despatchNo', d.despatch_no, 'outcome', dp.outcome, 'note', dp.note)
    FROM despatch_notes d CROSS JOIN LATERAL ${DELIVERY_PROBLEM} dp
    WHERE d.despatch_no = i.despatch_no AND dp.handled IS NULL
  ) END`;
