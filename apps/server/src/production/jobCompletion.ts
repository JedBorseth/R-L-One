import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** Puts an open job in progress. Joins the caller's transaction. */
export const startJob = (sql: SqlClient.SqlClient, woNo: number) =>
  sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${woNo} AND status = 'open'`;

/**
 * Completes a job and ticks every operation (its order line is left to staff). `auto` marks a
 * job that completed itself because its last operation's good quantity reached the planned
 * quantity: a correction that takes it back below reopens it. `reason`: why it was completed
 * with something missing. Joins the caller's transaction.
 */
export const completeJob = (
  sql: SqlClient.SqlClient,
  woNo: number,
  options: { readonly auto?: boolean; readonly reason?: string } = {},
) =>
  Effect.all([
    sql`
      UPDATE works_orders
      SET status = 'complete', completed_at = now(), auto_completed = ${options.auto ?? false},
          completion_reason = coalesce(${options.reason ?? null}, completion_reason)
      WHERE wo_no = ${woNo} AND status IN ('open', 'in_progress')
    `,
    sql`
      UPDATE job_operations SET completed_at = coalesce(completed_at, now())
      WHERE wo_no = ${woNo}
    `,
  ]);

/**
 * Puts a complete job back to work: in progress, or open when nothing was ever done on it.
 * The operations its completion ticked are unticked, and always its last one, so more can be
 * booked; steps finished before the job was completed stay ticked. Its completion reason is
 * cleared, and so is a hold it was completed under. Joins the caller's transaction, which must
 * hold the job's lock.
 */
export const reopenJob = (sql: SqlClient.SqlClient, woNo: number) =>
  Effect.all([
    // Completing ticks the rest of the route in the same transaction, so at the same time.
    sql`
      UPDATE job_operations o SET completed_at = NULL
      FROM works_orders w
      WHERE w.wo_no = o.wo_no AND o.wo_no = ${woNo} AND w.status = 'complete'
        AND o.completed_at IS NOT NULL
        AND (o.completed_at >= w.completed_at
             OR o.seq = (SELECT max(n.seq) FROM job_operations n WHERE n.wo_no = o.wo_no))
    `,
    sql`
      UPDATE works_orders w
      SET status = CASE WHEN EXISTS (SELECT 1 FROM job_operations o
                                     WHERE o.wo_no = w.wo_no
                                       AND (o.booked_qty <> 0 OR o.scrapped_qty <> 0
                                            OR o.setup_hours + o.run_hours + o.down_hours <> 0))
                          OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = w.wo_no)
                          OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
                        THEN 'in_progress' ELSE 'open' END,
          completed_at = NULL, completion_reason = '', auto_completed = false,
          held_at = NULL, held_by = NULL, hold_reason = NULL
      WHERE w.wo_no = ${woNo} AND w.status = 'complete'
    `,
  ]);
