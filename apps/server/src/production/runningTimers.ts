import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { invalidState } from "../shared/refusals.ts";
import { rowsOf } from "../shared/rows.ts";

const readTimers = rowsOf({ machineCode: Schema.String, operatorName: Schema.String });

export const timerRunsOn = (job: string) => `EXISTS (
  SELECT 1 FROM production_timers rt JOIN job_operations rto ON rto.id = rt.job_operation_id
  WHERE rto.wo_no = ${job}.wo_no AND rt.stopped_at IS NULL)`;

/** With its step `o` and operator `r`. */
export const RUNNING_TIMERS = `
  production_timers t
  JOIN job_operations o ON o.id = t.job_operation_id
  JOIN reference_codes r ON r.kind = 'operator' AND r.code = t.operator_code
  WHERE t.stopped_at IS NULL`;
export const TIMER_OPERATOR = `coalesce(nullif(r.description, ''), t.operator_code)`;

export const timerIsRunning = (
  woNo: number,
  running: { readonly machineCode: string; readonly operatorName: string },
) =>
  invalidState(
    "WorksOrder",
    woNo,
    `a timer is running on ${running.machineCode} for this job (${running.operatorName}); stop it first`,
  );

/**
 * Completing, cancelling or re-routing a job, or one operation, would leave a timer on it with
 * nothing to book against. Call it in the transaction that holds the job's lock, which starting a
 * timer also takes.
 */
export const requireNoTimer = (
  sql: SqlClient.SqlClient,
  on: { readonly woNo: number; readonly operationId?: number },
) =>
  Effect.gen(function* () {
    const [running] = yield* sql`
      SELECT t.machine_code AS "machineCode",
             ${sql.literal(TIMER_OPERATOR)} AS "operatorName"
      FROM ${sql.literal(RUNNING_TIMERS)} AND o.wo_no = ${on.woNo}
        AND ${on.operationId === undefined ? sql`true` : sql`o.id = ${on.operationId}`}
      ORDER BY t.started_at LIMIT 1
    `.pipe(readTimers);
    if (running) return yield* timerIsRunning(on.woNo, running);
  });
