import {
  type CurrentUser,
  InvalidState,
  type IsoDate,
  MergeableJob,
  type MergeWorksOrdersInput,
  NotFound,
  type SplitWorksOrderInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { ProductionCalendar } from "./Calendar.ts";
import { JobFactory } from "./JobFactory.ts";
import { voidJobSheet } from "./jobChanges.ts";
import { isSundryLine, OUTWORK_PO_NOS } from "./outworkSql.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";
import { RACK_TRIM } from "./rows.ts";
import { requireNoTimer, timerRunsOn } from "./runningTimers.ts";
import { setStockCost } from "./stockJobCost.ts";

/** What decides whether a job can be split or merged. */
const JobFacts = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  dueOn: Schema.String,
  partId: Schema.Int,
  /** The order line the job is made for, through the job it was split from if it was. */
  lineId: Schema.NullOr(Schema.Int),
  /** The job is the line's own, not one split off it. */
  ownsLine: Schema.Boolean,
  splitFrom: Schema.NullOr(Schema.Int),
  /** A kit's job, a component of one or a sample's: each is tied to what it is made for. */
  tied: Schema.Boolean,
  started: Schema.Boolean,
  timerRunning: Schema.Boolean,
  held: Schema.Boolean,
  outworkPoNos: Schema.Array(Schema.Int),
  /** Open purchase orders for the job's material, or for its order line's. */
  boardPoNos: Schema.Array(Schema.Int),
  /** Its board is with the person who decides it, decided from stock, or a roll is planned. */
  boardDecided: Schema.Boolean,
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
});
type JobFacts = typeof JobFacts.Type;
const decodeFacts = Schema.decodeUnknownEffect(Schema.Array(JobFacts));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const FACTS = `
  SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
         w.part_id AS "partId",
         job_line_id(w.sales_order_line_id, w.split_from_wo_no) AS "lineId",
         w.sales_order_line_id IS NOT NULL AS "ownsLine", w.split_from_wo_no AS "splitFrom",
         (w.kit_wo_no IS NOT NULL OR w.spec_sample_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)) AS tied,
         (EXISTS (SELECT 1 FROM production_bookings b JOIN job_operations o
                    ON o.id = b.job_operation_id WHERE o.wo_no = w.wo_no)
          OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
          OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = w.wo_no)
          OR ${RACK_TRIM}) AS started,
         ${timerRunsOn("w")} AS "timerRunning",
         w.held_at IS NOT NULL AS held,
         ${OUTWORK_PO_NOS} AS "outworkPoNos",
         ARRAY(SELECT DISTINCT pol.po_no FROM purchase_order_lines pol
               WHERE pol.status IN ('open', 'part_received')
                 AND (pol.works_order_no = w.wo_no
                      OR pol.sales_order_line_id = w.sales_order_line_id)
                 AND NOT ${isSundryLine("pol")}
               ORDER BY pol.po_no) AS "boardPoNos",
         (EXISTS (SELECT 1 FROM board_decisions bd
                  WHERE bd.wo_no = w.wo_no
                    AND (bd.status IN ('awaiting_decision', 'decided', 'returned')
                         OR (bd.status = 'processed' AND bd.choice = 'stock')))
          OR EXISTS (SELECT 1 FROM job_rolls jr
                     WHERE jr.wo_no = w.wo_no AND jr.used_at IS NULL)) AS "boardDecided",
         w.job_notes AS "jobNotes", w.special_requirements AS "specialRequirements"
  FROM works_orders w`;

/** Why a job can't be split or merged now; null when it can. */
const problem = (job: JobFacts): string | null => {
  if (job.status !== "open" && job.status !== "in_progress") {
    return `job is ${job.status.replace("_", " ")}`;
  }
  if (job.tied) return "a kit's, a kit component's or a sample's job can't be split or merged";
  if (job.started) return "the job has started: work, board or stock has been booked on it";
  if (job.timerRunning) return "a timer is running on the job: stop it first";
  if (job.outworkPoNos.length > 0) {
    return `the job is with a supplier on PO ${job.outworkPoNos.join(", ")}`;
  }
  if (job.boardPoNos.length > 0) {
    return `its board is on order on PO ${job.boardPoNos.join(", ")}: receive it first, then allocate each job its share`;
  }
  if (job.boardDecided)
    return "its board has been decided or sent for a decision: cancel that first";
  return null;
};

/** `kept` with each of `others` it does not already say, on lines of their own. */
const joined = (kept: string, others: ReadonlyArray<string>) =>
  [...new Set([kept, ...others].map((note) => note.trim()).filter(Boolean))].join("\n");

/**
 * Splits a job nothing was done on in two, and merges such jobs into one (docs/departures.md, "A
 * job can be split, and jobs merged"). An order line keeps its own job; jobs split off it point
 * at that one (`split_from_wo_no`), and what they make is held for the line under its number, so
 * despatch finds the boxes of them all.
 */
export class JobSplits extends Context.Service<
  JobSplits,
  {
    /** Answers with the new job's number. */
    readonly split: (
      input: SplitWorksOrderInput,
    ) => Effect.Effect<number, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Answers with the number of the job kept. */
    readonly merge: (
      input: MergeWorksOrdersInput,
    ) => Effect.Effect<number, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly mergeable: (woNo: number) => Effect.Effect<ReadonlyArray<MergeableJob>>;
  }
>()("rl-one/production/JobSplits") {
  static readonly layer = Layer.effect(
    JobSplits,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const ledger = yield* StockLedger;
      const jobs = yield* JobFactory;
      const suggestions = yield* PlanSuggestions;

      /** The jobs, locked in number order, then read: what a booking saved meanwhile counts. */
      const lock = Effect.fn("JobSplits.lock")(function* (woNos: ReadonlyArray<number>) {
        yield* sql`
          SELECT wo_no FROM works_orders WHERE ${sql.in("wo_no", woNos)} ORDER BY wo_no FOR UPDATE
        `.pipe(Effect.orDie);
        const rows = yield* sql`
          ${sql.literal(FACTS)} WHERE ${sql.in("w.wo_no", woNos)}
        `.pipe(Effect.flatMap(decodeFacts), Effect.orDie);
        const found: Array<JobFacts> = [];
        for (const woNo of woNos) {
          const row = rows.find((r) => r.woNo === woNo);
          if (!row) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
          yield* requireNoTimer(sql, { woNo });
          const why = problem(row);
          if (why !== null) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(woNo),
              message: why,
            });
          }
          found.push(row);
        }
        return found;
      });

      const split = Effect.fn("JobSplits.split")(function* (input: SplitWorksOrderInput) {
        return yield* Effect.gen(function* () {
          yield* holdNumbers(sql, "job");
          const [job] = yield* lock([input.woNo]);
          if (input.quantity >= job!.quantity) {
            return yield* new ValidationFailed({
              message: `the new job must make fewer than the job's ${job!.quantity.toLocaleString("en-CA")}`,
            });
          }
          const woNo = yield* sequences.next("job");
          // A job split again belongs to the line's own job, like the others split off it.
          const from = job!.lineId === null ? job!.woNo : (job!.splitFrom ?? job!.woNo);
          yield* sql`
            INSERT INTO works_orders (wo_no, split_from_wo_no, part_id, quantity, due_on, job_notes,
                                      special_requirements, board_required_on, unit_cost,
                                      held_at, held_by, hold_reason, cad_ready_at, cad_ready_by, rush,
                                      customer_return_line_id, created_by)
            SELECT ${woNo}::int, ${from}::int, part_id, ${input.quantity}::numeric,
                   ${input.dueOn ?? job!.dueOn}::date, job_notes, special_requirements,
                   board_required_on, unit_cost, held_at, held_by, hold_reason, cad_ready_at,
                   cad_ready_by, rush, customer_return_line_id, ${yield* actorId}
            FROM works_orders WHERE wo_no = ${job!.woNo}
          `;
          // The steps as they are on the job, changes made to its route included.
          yield* sql`
            INSERT INTO job_operations (wo_no, seq, machine_code, operation_code, setup_minutes,
                                        run_speed, operators, outside_process_code, piece,
                                        planned_qty)
            SELECT ${woNo}::int, seq, machine_code, operation_code, setup_minutes, run_speed,
                   operators, outside_process_code, piece,
                   round(planned_qty * ${input.quantity}::numeric / ${job!.quantity}::numeric)
            FROM job_operations WHERE wo_no = ${job!.woNo}
          `;
          // A sheet already printed says the old quantity. Voided first, so it says why.
          yield* voidJobSheet(sql, job!.woNo, `part of the job was split off to job ${woNo}`);
          yield* jobs.follow({ woNo: job!.woNo, quantity: job!.quantity - input.quantity });
          yield* suggestions.plan(woNo);
          yield* setStockCost(sql, job!.woNo);
          yield* setStockCost(sql, woNo);
          return woNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const merge = Effect.fn("JobSplits.merge")(function* (input: MergeWorksOrdersInput) {
        const woNos = [...new Set([input.woNo, ...input.otherWoNos])];
        if (woNos.length < 2) {
          return yield* new ValidationFailed({ message: "choose another job to merge" });
        }
        return yield* Effect.gen(function* () {
          const found = yield* lock(woNos);
          const asked = found[0]!;
          for (const job of found) {
            if (job.partId !== asked.partId) {
              return yield* new ValidationFailed({
                message: `job ${job.woNo} is for another item, or another version of it`,
              });
            }
            if (job.lineId !== asked.lineId) {
              return yield* new ValidationFailed({
                message: `job ${job.woNo} is not for the same order line: only the jobs of one line, or jobs for stock, can be merged`,
              });
            }
          }
          const kept = found.find((job) => job.ownsLine) ?? asked;
          const others = found.filter((job) => job !== kept);
          const held = kept.held ? undefined : others.find((job) => job.held);
          if (held) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(held.woNo),
              message: "the job is on hold: release it first",
            });
          }
          const reference = `WO ${kept.woNo} merged with ${others.map((job) => job.woNo).join(", ")}`;
          for (const job of others) {
            // Board in and held for the job goes with its quantity.
            const pallets = yield* sql`
              SELECT id FROM pallets WHERE works_order_no = ${job.woNo} AND quantity > 0
              ORDER BY id FOR UPDATE
            `.pipe(Effect.flatMap(decodeIds));
            for (const { id } of pallets) {
              yield* ledger.allocate(id, kept.woNo, reference).pipe(Effect.orDie);
            }
            // What sundry POs bought for it costs the job it is now part of.
            yield* sql`
              UPDATE purchase_order_lines pol SET works_order_no = ${kept.woNo}
              WHERE pol.works_order_no = ${job.woNo} AND ${sql.literal(isSundryLine("pol"))}
            `;
            yield* sql`
              UPDATE works_orders SET status = 'cancelled', merged_into_wo_no = ${kept.woNo}
              WHERE wo_no = ${job.woNo}
            `;
          }
          const dueOn = found.map((job) => job.dueOn).sort()[0]! as IsoDate;
          yield* voidJobSheet(
            sql,
            kept.woNo,
            `job ${others.map((job) => job.woNo).join(", ")} was merged into it`,
          );
          yield* jobs.follow({
            woNo: kept.woNo,
            quantity: found.reduce((sum, job) => sum + job.quantity, 0),
            ...(dueOn === kept.dueOn ? {} : { dueOn }),
          });
          yield* sql`
            UPDATE works_orders
            SET job_notes = ${joined(
              kept.jobNotes,
              others.map((job) => job.jobNotes),
            )},
                special_requirements = ${joined(
                  kept.specialRequirements,
                  others.map((job) => job.specialRequirements),
                )}
            WHERE wo_no = ${kept.woNo}
          `;
          // A rush stock job makes the job it joins rush; a line's jobs take it from the line.
          yield* sql`
            UPDATE works_orders SET rush = true
            WHERE wo_no = ${kept.woNo} AND NOT rush
              AND EXISTS (SELECT 1 FROM works_orders o
                          WHERE o.rush AND ${sql.in(
                            "o.wo_no",
                            others.map((job) => job.woNo),
                          )})
          `;
          // The jobs are for one version of one item, so CAD ready for one is ready for all.
          yield* sql`
            UPDATE works_orders w SET cad_ready_at = o.cad_ready_at, cad_ready_by = o.cad_ready_by
            FROM (SELECT cad_ready_at, cad_ready_by FROM works_orders
                  WHERE cad_ready_at IS NOT NULL AND ${sql.in(
                    "wo_no",
                    others.map((job) => job.woNo),
                  )}
                  ORDER BY cad_ready_at LIMIT 1) o
            WHERE w.wo_no = ${kept.woNo} AND w.cad_ready_at IS NULL
          `;
          yield* setStockCost(sql, kept.woNo);
          return kept.woNo;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
      });

      const mergeable = Effect.fn("JobSplits.mergeable")(function* (woNo: number) {
        const rows = yield* sql`
          ${sql.literal(FACTS)}
          JOIN works_orders a ON a.wo_no = ${woNo} AND a.part_id = w.part_id
          WHERE w.status IN ('open', 'in_progress')
            AND job_line_id(w.sales_order_line_id, w.split_from_wo_no)
                IS NOT DISTINCT FROM job_line_id(a.sales_order_line_id, a.split_from_wo_no)
          ORDER BY w.wo_no
        `.pipe(Effect.flatMap(decodeFacts), Effect.orDie);
        const can = rows.filter((job) => problem(job) === null);
        if (!can.some((job) => job.woNo === woNo)) return [];
        return can
          .filter((job) => job.woNo !== woNo)
          .map(
            (job) =>
              new MergeableJob({
                woNo: job.woNo,
                quantity: job.quantity,
                dueOn: job.dueOn as IsoDate,
                splitFrom: job.splitFrom,
              }),
          );
      });

      return JobSplits.of({ split, merge, mergeable });
    }),
  ).pipe(Layer.provide(PlanSuggestions.layer), Layer.provide(ProductionCalendar.layer));
}
