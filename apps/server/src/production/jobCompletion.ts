import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** Puts an open job in progress. Joins the caller's transaction. */
export const startJob = (sql: SqlClient.SqlClient, woNo: number) =>
  sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${woNo} AND status = 'open'`;

/**
 * Completes a job and ticks every operation (its order line is left to staff). Joins the
 * caller's transaction.
 */
export const completeJob = (sql: SqlClient.SqlClient, woNo: number) =>
  Effect.all([
    sql`
      UPDATE works_orders SET status = 'complete', completed_at = now()
      WHERE wo_no = ${woNo} AND status IN ('open', 'in_progress')
    `,
    sql`
      UPDATE job_operations SET completed_at = coalesce(completed_at, now())
      WHERE wo_no = ${woNo}
    `,
  ]);
