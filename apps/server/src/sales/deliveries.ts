import { CALL_OFF_DESPATCHED } from "./CallOffRepo.ts";

/** What a line still has to deliver, and by when (docs/sales.md, "Call-offs"). */

/**
 * What line `l` still owes, as rows of `call_off_id, seq, reference, due_on, quantity`: one without
 * a schedule, else one per instalment not fully shipped. If earlier ones shipped over, the last
 * shrink: together they never exceed what is left. The quantity no instalment calls off
 * (`call_off_id` null) follows the schedule.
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
 * Its earliest instalment not fully shipped, else its due date. A line is late once this has
 * passed.
 */
export const nextDueOn = (l: string) => `
  coalesce((SELECT min(nd.due_on) FROM (${outstandingDeliveries(l)}) nd), ${l}.due_on)`;

/**
 * The day of the instalment it delivered (`co`), else for quantity none calls off the last one's,
 * or the line's if that is later.
 */
export const shipmentDueOn = (l: string, co: string) => `
  coalesce(${co}.due_on,
           greatest(${l}.due_on, (SELECT max(sd.due_on) FROM sales_order_call_offs sd
                                  WHERE sd.sales_order_line_id = ${l}.id)))`;

/** `shipmentDueOn` before we moved it: on-time shipping is measured against it. */
export const shipmentPromisedOn = (l: string, co: string) => `
  coalesce(${co}.promised_on, ${co}.due_on,
           greatest(coalesce(${l}.promised_on, ${l}.due_on),
                    (SELECT max(coalesce(sd.promised_on, sd.due_on)) FROM sales_order_call_offs sd
                     WHERE sd.sales_order_line_id = ${l}.id)))`;

export const hasSchedule = (l: string) => `
  EXISTS (SELECT 1 FROM sales_order_call_offs sc WHERE sc.sales_order_line_id = ${l}.id)`;

/** The next instalment of an open line with a schedule, else the job's own due date. */
export const JOB_NEEDED_BY = `
  coalesce((SELECT ${nextDueOn("nl")} FROM sales_order_lines nl
            WHERE nl.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
              AND nl.status = 'open' AND ${hasSchedule("nl")}), w.due_on)`;
