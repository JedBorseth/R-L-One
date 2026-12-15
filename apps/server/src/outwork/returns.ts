import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { completeJob, startJob } from "../production/jobCompletion.ts";
import { requireNoTimer } from "../production/runningTimers.ts";

const StepRow = Schema.Struct({
  woNo: Schema.Int,
  jobOpen: Schema.Boolean,
  bookedQty: Schema.Number,
  /** No operation of the job comes after this one. */
  last: Schema.Boolean,
  /** The job assembles a kit from its components. */
  isKit: Schema.Boolean,
  /** Another purchase order line for the step is still open. */
  moreToCome: Schema.Boolean,
});
const decodeSteps = Schema.decodeUnknownEffect(Schema.Array(StepRow));
const decodeJobs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ open: Schema.Boolean })),
);

/**
 * Books work back from a supplier onto its job step, in the step's own quantity. With its
 * purchase order line complete and no other one open, the step is done; like booking the last
 * operation complete, the last step done completes the job (go-live questionnaire P8, P9), unless
 * it is a kit job.
 *
 * A supplier's return is not an operator's booking, so it adds to the step's totals without a
 * `production_bookings` row: the goods receipt is its record. Joins the caller's transaction.
 *
 * Refused if it would complete the job while a shop-floor timer still runs on one of its steps.
 */
export const returnWork = Effect.fn("Outwork.returnWork")(
  function* (
    sql: SqlClient.SqlClient,
    input: {
      readonly operationId: number;
      readonly goodQty: number;
      readonly scrapQty: number;
      readonly complete: boolean;
    },
  ) {
    const [step] = yield* sql`
    SELECT o.wo_no AS "woNo", w.status IN ('open', 'in_progress') AS "jobOpen",
           o.booked_qty::float8 AS "bookedQty",
           NOT EXISTS (SELECT 1 FROM job_operations n
                       WHERE n.wo_no = o.wo_no AND n.seq > o.seq) AS last,
           EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no) AS "isKit",
           EXISTS (SELECT 1 FROM purchase_order_lines pl
                   WHERE pl.job_operation_id = o.id AND pl.status IN ('open', 'part_received'))
             AS "moreToCome"
    FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
    WHERE o.id = ${input.operationId}
    FOR UPDATE OF o, w
  `.pipe(Effect.flatMap(decodeSteps));
    if (!step) return;
    yield* sql`
    UPDATE job_operations
    SET booked_qty = booked_qty + ${input.goodQty}, scrapped_qty = scrapped_qty + ${input.scrapQty}
    WHERE id = ${input.operationId}
  `;
    // Work that comes back after its job was closed is still counted, and changes nothing else.
    if (!step.jobOpen) return;
    yield* startJob(sql, step.woNo);
    if (!input.complete || step.moreToCome || step.bookedQty + input.goodQty <= 0) return;
    yield* sql`
    UPDATE job_operations SET completed_at = coalesce(completed_at, now())
    WHERE id = ${input.operationId}
  `;
    // A kit job is complete once its kits are in stock, which assembling them does.
    if (!step.last || step.isKit) return;
    yield* requireNoTimer(sql, { woNo: step.woNo });
    yield* completeJob(sql, step.woNo);
  },
  Effect.catchTag(["SqlError", "SchemaError"], Effect.die),
);

/**
 * A job whose whole item was bought starts when the first of it arrives and is complete once
 * its purchase order line is. Joins the caller's transaction.
 */
export const returnWholeItem = Effect.fn("Outwork.returnWholeItem")(function* (
  sql: SqlClient.SqlClient,
  input: { readonly woNo: number; readonly complete: boolean },
) {
  const [job] = yield* sql`
    SELECT status IN ('open', 'in_progress') AS open FROM works_orders
    WHERE wo_no = ${input.woNo} FOR UPDATE
  `.pipe(Effect.flatMap(decodeJobs));
  if (!job?.open) return;
  yield* startJob(sql, input.woNo);
  if (input.complete) yield* completeJob(sql, input.woNo);
}, Effect.orDie);

const TakeBackRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
});
const decodeTakeBacks = Schema.decodeUnknownEffect(Schema.Array(TakeBackRow));

/**
 * Undoes `returnWork` for a goods receipt that is being cancelled: the work comes off the job
 * step's totals and the step is open again. Joins the caller's transaction.
 *
 * Returns the job's number and status when the job is no longer open (complete, closed or
 * cancelled) and nothing was changed: reopening a job is not the receipt's to do.
 */
export const takeBackWork = Effect.fn("Outwork.takeBackWork")(
  function* (
    sql: SqlClient.SqlClient,
    input: { readonly operationId: number; readonly goodQty: number; readonly scrapQty: number },
  ) {
    const [step] = yield* sql`
      SELECT w.wo_no AS "woNo", w.status
      FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
      WHERE o.id = ${input.operationId}
      FOR UPDATE OF o, w
    `.pipe(Effect.flatMap(decodeTakeBacks));
    if (!step) return null;
    if (step.status !== "open" && step.status !== "in_progress") return step;
    yield* sql`
      UPDATE job_operations
      SET booked_qty = greatest(booked_qty - ${input.goodQty}, 0),
          scrapped_qty = greatest(scrapped_qty - ${input.scrapQty}, 0),
          completed_at = NULL
      WHERE id = ${input.operationId}
    `;
    return null;
  },
  Effect.catchTag(["SqlError", "SchemaError"], Effect.die),
);

/** The job a whole-item (back-to-back) line buys, when it is no longer open. */
export const closedWholeItemJob = Effect.fn("Outwork.closedWholeItemJob")(
  function* (sql: SqlClient.SqlClient, woNo: number) {
    const [job] = yield* sql`
      SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE
    `.pipe(Effect.flatMap(decodeTakeBacks));
    return job && job.status !== "open" && job.status !== "in_progress" ? job : null;
  },
  Effect.catchTag(["SqlError", "SchemaError"], Effect.die),
);
