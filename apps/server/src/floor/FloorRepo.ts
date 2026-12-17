import {
  businessDate,
  FloorJob,
  FloorMachine,
  InvalidState,
  NotFound,
  ProductionTimer,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { JOB_BOARD_JSON } from "../production/jobBoardSql.ts";
import { MANUAL_TIME, MULTI_OP } from "../production/operationFlags.ts";
import { IN_HOUSE, WHOLE_ITEM_PO } from "../production/outworkSql.ts";
import {
  BOARD_ISSUED,
  BOARD_JOB_COLUMNS,
  HAND_WORK,
  NEEDS_BOARD,
  REMAINING_QTY,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";
import { PREVIOUS_OPERATION_JOIN } from "../production/stepSql.ts";
import { heldSecondsOn, netSecondsOf, pausedSecondsOf } from "./timerSql.ts";

const decodeTimers = Schema.decodeUnknownEffect(Schema.Array(ProductionTimer));
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(FloorJob));
const decodeMachines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, description: Schema.String })),
);
const decodeSteps = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      machineCode: Schema.String,
      complete: Schema.Boolean,
      jobStatus: Schema.String,
      /** A supplier does the step. */
      outside: Schema.Boolean,
      wholeItemPoNo: Schema.NullOr(Schema.Int),
    }),
  ),
);

/** How far ahead of today a machine's tablet shows planned work. */
const UPCOMING_DAYS = 14;

/** Select list for an operation `o` of job `w` as a `FloorJob`. */
const FLOOR_JOB_COLUMNS = `
  o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
  o.operation_code AS "operationCode", o.planned_on::text AS "plannedOn",
  o.sequence_on_day AS "sequenceOnDay", o.planned_qty::float8 AS "plannedQty",
  o.booked_qty::float8 AS "bookedQty", o.scrapped_qty::float8 AS "scrappedQty",
  ${REMAINING_QTY} AS "remainingQty", o.setup_hours::float8 AS "setupHours",
  o.run_hours::float8 AS "runHours", o.down_hours::float8 AS "downHours",
  o.setup_minutes AS "setupMinutes", o.run_speed::float8 AS "runSpeed",
  ${BOARD_JOB_COLUMNS},
  w.job_notes AS "jobNotes", w.special_requirements AS "specialRequirements",
  NOT EXISTS (SELECT 1 FROM job_operations n WHERE n.wo_no = o.wo_no AND n.seq > o.seq)
    AS "lastOperation",
  (${NEEDS_BOARD} AND ${BOARD_ISSUED} <= 0) AS "boardMissing",
  EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no) AS "kitJob",
  ${HAND_WORK} AS "handWork",
  ${MANUAL_TIME()} AS "manualTime",
  ${MULTI_OP()} AS "multiOp",
  ${heldSecondsOn("o", "setup")} AS "heldSetupSeconds",
  ${heldSecondsOn("o", "run")} AS "heldRunSeconds",
  ${JOB_BOARD_JSON} AS board`;

/** What the shop floor reads: a machine's jobs for the day and the days after, a scanned job, and the timers. */
export class FloorRepo extends Context.Service<
  FloorRepo,
  {
    readonly machine: (code: string) => Effect.Effect<FloorMachine, NotFound>;
    /** A job by its number, as the step the machine has still to do on it. */
    readonly job: (
      machineCode: string,
      woNo: number,
    ) => Effect.Effect<FloorJob, NotFound | InvalidState>;
    readonly timer: (id: number) => Effect.Effect<ProductionTimer, NotFound>;
    /** Every timer on a machine, paused ones included, oldest first. */
    readonly running: Effect.Effect<ReadonlyArray<ProductionTimer>>;
    /** The timers on one machine, paused ones included, oldest first. */
    readonly runningOn: (machineCode: string) => Effect.Effect<ReadonlyArray<ProductionTimer>>;
  }
>()("rl-one/floor/FloorRepo") {
  static readonly layer = Layer.effect(
    FloorRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const timers = (where: ReturnType<typeof sql.and>) =>
        sql`
          SELECT t.id, t.machine_code AS "machineCode", m.description AS "machineDescription",
                 o.id AS "operationId", o.wo_no AS "woNo", o.seq, p.part_no AS "partNo",
                 c.name AS "customerName", o.planned_qty::float8 AS "plannedQty",
                 o.booked_qty::float8 AS "bookedQty", t.kind, t.operator_code AS "operatorCode",
                 coalesce(nullif(op.description, ''), op.code) AS "operatorName",
                 t.downtime_reason_code AS "downtimeReasonCode",
                 coalesce(nullif(dr.description, ''), dr.code) AS "downtimeReason",
                 t.started_at AS "startedAt", t.stopped_at AS "stoppedAt",
                 ${sql.literal(netSecondsOf("t"))} AS "elapsedSeconds",
                 ${sql.literal(pausedSecondsOf("t"))} AS "pausedSeconds",
                 pause.started_at AS "pausedAt", pause.reason AS "pauseReason", t.held,
                 t.booking_id AS "bookingId", t.discarded, t.multi_op AS "multiOp"
          FROM production_timers t
          LEFT JOIN production_timer_pauses pause
            ON pause.timer_id = t.id AND pause.ended_at IS NULL
          JOIN machines m ON m.code = t.machine_code
          JOIN job_operations o ON o.id = t.job_operation_id
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          JOIN reference_codes op ON op.kind = 'operator' AND op.code = t.operator_code
          LEFT JOIN reference_codes dr
            ON dr.kind = 'downtime_reason' AND dr.code = t.downtime_reason_code
          WHERE ${where}
          ORDER BY t.started_at, t.id
        `.pipe(Effect.flatMap(decodeTimers), Effect.orDie);

      const jobs = (where: ReturnType<typeof sql.and>) =>
        sql`
          SELECT ${sql.literal(FLOOR_JOB_COLUMNS)}
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          ${sql.literal(PREVIOUS_OPERATION_JOIN)}
          WHERE ${where}
          ORDER BY o.planned_on, o.sequence_on_day NULLS LAST, o.wo_no, o.seq
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);

      const findMachine = Effect.fn("FloorRepo.findMachine")(function* (code: string) {
        const [machine] =
          yield* sql`SELECT code, description FROM machines WHERE code = ${code}`.pipe(
            Effect.flatMap(decodeMachines),
            Effect.orDie,
          );
        if (!machine) return yield* new NotFound({ entity: "Machine", key: code });
        return machine;
      });

      const runningOn = (machineCode: string) =>
        timers(sql.and([sql`t.stopped_at IS NULL`, sql`t.machine_code = ${machineCode}`]));

      const machine = Effect.fn("FloorRepo.machine")(function* (code: string) {
        const today = businessDate();
        // One round of queries: the timed jobs are found by the running timers' operations,
        // not by waiting for the timers first.
        const [found, running, timed, planned] = yield* Effect.all(
          [
            findMachine(code),
            runningOn(code),
            jobs(
              sql.and([
                sql`o.id IN (SELECT job_operation_id FROM production_timers
                             WHERE machine_code = ${code} AND stopped_at IS NULL)`,
              ]),
            ),
            jobs(
              sql.and([
                sql`o.machine_code = ${code}`,
                sql`o.planned_on <= ${today}::date + ${UPCOMING_DAYS}::int`,
                sql`o.completed_at IS NULL`,
                sql`w.status IN ('open', 'in_progress')`,
                sql.literal(IN_HOUSE),
              ]),
            ),
          ],
          { concurrency: "unbounded" },
        );
        const timedJobs = running.flatMap((t) =>
          timed.filter((j) => j.operationId === t.operationId),
        );
        const timer = running[0] ?? null;
        return new FloorMachine({
          machineCode: found.code,
          machineDescription: found.description,
          today,
          timer,
          timedJob: timer === null ? null : (timedJobs[0] ?? null),
          timers: running,
          timedJobs,
          jobs: planned.filter((j) => j.plannedOn! <= today),
          upcoming: planned.filter((j) => j.plannedOn! > today),
        });
      });

      const job = Effect.fn("FloorRepo.job")(function* (machineCode: string, woNo: number) {
        yield* findMachine(machineCode);
        const steps = yield* sql`
          SELECT o.id, o.machine_code AS "machineCode", o.completed_at IS NOT NULL AS complete,
                 w.status AS "jobStatus", o.outside_process_code IS NOT NULL AS outside,
                 ${sql.literal(WHOLE_ITEM_PO)} AS "wholeItemPoNo"
          FROM works_orders w JOIN job_operations o ON o.wo_no = w.wo_no
          WHERE w.wo_no = ${woNo} ORDER BY o.seq
        `.pipe(Effect.flatMap(decodeSteps), Effect.orDie);
        const [first] = steps;
        if (!first) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        const refuse = (message: string) =>
          new InvalidState({ entity: "WorksOrder", key: String(woNo), message });
        if (first.jobStatus === "complete" || first.jobStatus === "cancelled") {
          return yield* refuse(`job ${woNo} is ${first.jobStatus}`);
        }
        if (first.wholeItemPoNo !== null) {
          return yield* refuse(
            `the whole item of job ${woNo} is being bought on PO ${first.wholeItemPoNo}`,
          );
        }
        // A supplier's steps keep the machine they were routed to, but do not run on it.
        const ours = steps.filter((s) => !s.outside);
        const here = ours.filter((s) => s.machineCode === machineCode);
        const next = here.find((s) => !s.complete);
        if (next) return (yield* jobs(sql.and([sql`o.id = ${next.id}`])))[0]!;
        if (here.length > 0) return yield* refuse(`job ${woNo} is finished on ${machineCode}`);
        if (steps.some((s) => s.outside && !s.complete && s.machineCode === machineCode)) {
          return yield* refuse(`a supplier does that step of job ${woNo}`);
        }
        const elsewhere = [...new Set(ours.filter((s) => !s.complete).map((s) => s.machineCode))];
        return yield* refuse(
          `job ${woNo} does not run on ${machineCode}${
            elsewhere.length > 0 ? `; it is routed to ${elsewhere.join(", ")}` : ""
          }`,
        );
      });

      const timer = Effect.fn("FloorRepo.timer")(function* (id: number) {
        const [row] = yield* timers(sql.and([sql`t.id = ${id}`]));
        if (!row) return yield* new NotFound({ entity: "ProductionTimer", key: String(id) });
        return row;
      });

      return FloorRepo.of({
        machine,
        job,
        timer,
        running: timers(sql.and([sql`t.stopped_at IS NULL`])),
        runningOn,
      });
    }),
  );
}
