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
     'stillBilled', dp.still_billed,
     'resolution', CASE WHEN dp.handled = 'no_action' THEN json_build_object(
       'note', dp.resolved_note, 'at', dp.resolved_at,
       'by', (SELECT ru.name FROM auth_user ru WHERE ru.id = dp.resolved_by)) END)
   FROM ${DELIVERY_PROBLEM} dp)`;

/** `InvoiceSummary.deliveryProblem` of invoice `i`: only while it is open. */
export const INVOICE_PROBLEM_JSON = `
  CASE WHEN i.type = 'invoice' AND i.status <> 'void' AND i.despatch_no IS NOT NULL THEN (
    SELECT json_build_object('despatchNo', d.despatch_no, 'outcome', dp.outcome, 'note', dp.note,
                             'shortLines', dp.short_lines)
    FROM despatch_notes d CROSS JOIN LATERAL ${DELIVERY_PROBLEM} dp
    WHERE d.despatch_no = i.despatch_no AND dp.handled IS NULL
  ) END`;
