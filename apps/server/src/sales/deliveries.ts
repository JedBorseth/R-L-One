import { CALL_OFF_DESPATCHED } from "./CallOffRepo.ts";

/**
 * What a sales order line still has to deliver, and by when. One rule, shared by the despatch
 * due list, the overview's late lines, the order screens and the customer's status page
 * (docs/sales.md, "Call-offs").
 */

/**
 * The deliveries line `l` (an alias of `sales_order_lines`) still owes, as rows of
 * `call_off_id, seq, reference, due_on, quantity`, for use as a subquery:
 *
 * - without a call-off schedule, one row: what is outstanding, on the line's due date;
 * - with one, a row per instalment not fully shipped, on its date. Together they never exceed
 *   what the line has left, so if earlier deliveries shipped over, the last instalments shrink;
 * - then the quantity no instalment calls off (`call_off_id` null). It follows the schedule:
 *   due on the last instalment's date, or the line's if that is later.
 */
export const outstandingDeliveries = (l: string) => `
  SELECT d.call_off_id, d.seq, d.reference, d.due_on, d.quantity
  FROM (
    SELECT co.id AS call_off_id, co.seq, co.reference, co.due_on,
           least(co.owed, ${l}.quantity - ${l}.despatched_qty
                   - coalesce(sum(co.owed) OVER (ORDER BY co.due_on, co.seq
                                                 ROWS BETWEEN UNBOUNDED PRECEDING
                                                          AND 1 PRECEDING), 0)) AS quantity
    FROM (
      SELECT co.id, co.seq, co.reference, co.due_on,
             greatest(co.quantity - ${CALL_OFF_DESPATCHED}, 0) AS owed
      FROM sales_order_call_offs co
      WHERE co.sales_order_line_id = ${l}.id
    ) co
    UNION ALL
    SELECT NULL, NULL, NULL, greatest(${l}.due_on, s.last_due),
           ${l}.quantity - ${l}.despatched_qty - coalesce(s.owed, 0)
    FROM (
      SELECT max(co.due_on) AS last_due,
             sum(greatest(co.quantity - ${CALL_OFF_DESPATCHED}, 0)) AS owed
      FROM sales_order_call_offs co
      WHERE co.sales_order_line_id = ${l}.id
    ) s
  ) d
  WHERE d.quantity > 0`;

/**
 * The day line `l`'s next delivery is due: its earliest instalment not fully shipped, else its
 * due date. A line is late when this day has passed, not when its own due date has.
 */
export const nextDueOn = (l: string) => `
  coalesce((SELECT min(nd.due_on) FROM (${outstandingDeliveries(l)}) nd), ${l}.due_on)`;

/**
 * The day a shipment of line `l` was due: that of the instalment it delivered (`co`, its
 * `sales_order_call_offs` row or nulls), else, for quantity no instalment calls off, the last
 * instalment's or the line's if that is later. A line with no schedule keeps its own date.
 */
export const shipmentDueOn = (l: string, co: string) => `
  coalesce(${co}.due_on,
           greatest(${l}.due_on, (SELECT max(sd.due_on) FROM sales_order_call_offs sd
                                  WHERE sd.sales_order_line_id = ${l}.id)))`;

/**
 * The day a shipment of line `l` was first promised: `shipmentDueOn` before we moved it
 * (docs/sales.md, "Moved dates"). On-time shipping is measured against it.
 */
export const shipmentPromisedOn = (l: string, co: string) => `
  coalesce(${co}.promised_on, ${co}.due_on,
           greatest(coalesce(${l}.promised_on, ${l}.due_on),
                    (SELECT max(coalesce(sd.promised_on, sd.due_on)) FROM sales_order_call_offs sd
                     WHERE sd.sales_order_line_id = ${l}.id)))`;

/** Whether line `l` has a call-off schedule. */
export const hasSchedule = (l: string) => `
  EXISTS (SELECT 1 FROM sales_order_call_offs sc WHERE sc.sales_order_line_id = ${l}.id)`;

/**
 * The day job `w` is needed: the next instalment of an open line called off in instalments, else
 * the job's own due date. A job is late once it has passed.
 */
export const JOB_NEEDED_BY = `
  coalesce((SELECT ${nextDueOn("nl")} FROM sales_order_lines nl
            WHERE nl.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
              AND nl.status = 'open' AND ${hasSchedule("nl")}), w.due_on)`;
