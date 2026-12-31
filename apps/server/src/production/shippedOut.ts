/**
 * Job `<job>` has nothing left to make: the order line it is for (its kit's, for a component) has
 * all shipped or is closed. Such a job is off the plan and the late jobs by itself, and last on the
 * tablets, though it stays open until somebody completes it (docs/departures.md, "A job whose
 * order has shipped is off the plan"). Never one that makes goods again, for a return or a
 * complaint: its line shipped the first time round.
 *
 * One value read by primary key, not an `EXISTS`, for the reason `JOB_RUSH` gives.
 */
export const shippedOut = (job: string) => `coalesce((
  SELECT sl.status = 'complete' OR (sl.status = 'open' AND sl.despatched_qty >= sl.quantity)
  FROM works_orders sr
  JOIN sales_order_lines sl ON sl.id = job_line_id(sr.sales_order_line_id, sr.split_from_wo_no)
  WHERE sr.wo_no = coalesce(${job}.kit_wo_no, ${job}.wo_no)
    AND ${job}.customer_return_line_id IS NULL AND sr.customer_return_line_id IS NULL
    AND coalesce((SELECT false FROM complaint_links sk
                  WHERE sk.wo_no IN (${job}.wo_no, ${job}.split_from_wo_no)
                     OR sk.order_no = sl.order_no LIMIT 1), true)), false)`;

/** Job `w` is open work: what the plan and the lists of late jobs are made of. */
export const ON_PLAN = `(w.status IN ('open', 'in_progress') AND NOT ${shippedOut("w")})`;
