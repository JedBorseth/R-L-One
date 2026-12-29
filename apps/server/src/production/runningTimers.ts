import { InvalidState } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodeTimers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ machineCode: Schema.String, operatorName: Schema.String })),
);

/** A shop-floor timer is running on job `<job>` (works_orders). */
export const timerRunsOn = (job: string) => `EXISTS (
  SELECT 1 FROM production_timers rt JOIN job_operations rto ON rto.id = rt.job_operation_id
  WHERE rto.wo_no = ${job}.wo_no AND rt.stopped_at IS NULL)`;

/** A timer running on a step: `t`, joined to its step `o` and its operator `r`. */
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
  new InvalidState({
    entity: "WorksOrder",
    key: String(woNo),
    message: `a timer is running on ${running.machineCode} for this job (${running.operatorName}); stop it first`,
  });

/**
 * Fails while a shop-floor timer runs on the job (or on just one of its operations):
 * completing, cancelling or re-routing it would leave the timer with nothing to book
 * against. Call it inside the transaction that holds the job's lock; starting a timer takes
 * the same lock.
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
    `.pipe(Effect.flatMap(decodeTimers), Effect.orDie);
    if (running) return yield* timerIsRunning(on.woNo, running);
  });
