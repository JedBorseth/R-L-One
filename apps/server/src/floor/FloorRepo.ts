import {
  BUSINESS_TIME_ZONE,
  businessDate,
  FLOOR_NOTICE_DAYS,
  FloorJob,
  FloorMachine,
  FloorNotice,
  FloorOutput,
  InvalidState,
  NotFound,
  ProductionTimer,
} from "@rl-one/domain";
import { shopFloorNotes } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { JOB_BOARD_JSON } from "../production/jobBoardSql.ts";
import { MANUAL_TIME, MULTI_OP } from "../production/operationFlags.ts";
import { IN_HOUSE, placeOf, WHOLE_ITEM_PO } from "../production/outworkSql.ts";
import {
  BOARD_ISSUED,
  BOARD_JOB_COLUMNS,
  HAND_WORK,
  LOADED_QTY,
  NEEDS_BOARD,
  REMAINING_QTY,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";
import { shippedOut } from "../production/shippedOut.ts";
import { PREVIOUS_OPERATION_JOIN } from "../production/stepSql.ts";
import { heldSecondsOn, netSecondsOf, pausedSecondsOf } from "./timerSql.ts";

const decodeTimers = Schema.decodeUnknownEffect(Schema.Array(ProductionTimer));
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(FloorJob));
const decodeOutput = Schema.decodeUnknownEffect(Schema.Array(FloorOutput));
const decodeNotices = Schema.decodeUnknownEffect(Schema.Array(FloorNotice));
const decodeDay = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      woNo: Schema.Int,
      plannedOn: Schema.String,
      sequenceOnDay: Schema.NullOr(Schema.Int),
    }),
  ),
);
const decodeLine = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ code: Schema.String, description: Schema.String, head: Schema.Boolean }),
  ),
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

/** A floor notice `n` still on the tablets that have not closed it: under a week old. */
export const SHOWING = `n.withdrawn_at IS NULL
  AND n.sent_at > now() - make_interval(days => ${FLOOR_NOTICE_DAYS})`;

/** Select list for a floor notice `n` sent by `u` as a `FloorNotice`. */
export const NOTICE_COLUMNS = `n.id, n.message, n.machine_codes AS "machineCodes",
  coalesce(nullif(u.name, ''), u.email, '') AS "sentBy", n.sent_at AS "sentAt"`;

/**
 * The plant day of a timestamp column. The zone is a code constant written into the SQL, not a
 * bound parameter, so the expression matches the plant-day indexes on job operations and
 * bookings.
 */
const plantDay = (column: string) => `(${column} AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`;

/**
 * The jobs whose order has shipped in full after the rest: nobody waits for them, so none is the
 * machine's next job.
 */
const shippedLast = (jobs: ReadonlyArray<FloorJob>) => [
  ...jobs.filter((j) => !j.shippedInFull),
  ...jobs.filter((j) => j.shippedInFull),
];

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
  ${BOARD_JOB_COLUMNS}, ${shippedOut("w")} AS "shippedInFull",
  coalesce((SELECT cl.status = 'complete' AND cl.despatched_qty < cl.quantity
            FROM sales_order_lines cl
            WHERE cl.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)), false)
    AS "orderClosedShort",
  CASE WHEN coalesce(v.die_cut, false) THEN coalesce(v.die_ref, '') ELSE '' END AS "dieRef",
  coalesce(v.print_ref, '') AS "printRef", coalesce(v.colours, '{}') AS colours,
  w.job_notes AS "jobNotes", w.special_requirements AS "specialRequirements",
  NOT EXISTS (SELECT 1 FROM job_operations n WHERE n.wo_no = o.wo_no AND n.seq > o.seq)
    AS "lastOperation",
  (${NEEDS_BOARD} AND ${BOARD_ISSUED} <= 0) AS "boardMissing",
  w.job_sheet_printed_at IS NOT NULL AS "jobSheetPrinted", ${LOADED_QTY} AS "loadedQty",
  CASE WHEN w.job_sheet_printed_at IS NULL THEN w.job_sheet_void_note ELSE '' END
    AS "jobSheetVoidNote",
  EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no) AS "kitJob",
  ${HAND_WORK} AS "handWork",
  ${MANUAL_TIME()} AS "manualTime",
  ${MULTI_OP()} AS "multiOp",
  ${heldSecondsOn("o", "setup")} AS "heldSetupSeconds",
  ${heldSecondsOn("o", "run")} AS "heldRunSeconds",
  ${JOB_BOARD_JSON} AS board,
  (SELECT ${placeOf("nx")} FROM job_operations nx WHERE nx.wo_no = o.wo_no AND nx.seq > o.seq
   ORDER BY nx.seq LIMIT 1) AS "nextMachineCode",
  s.item_no AS "specNo", item_flag_ids(s.id) AS "flagIds"`;

/**
 * The machines one tablet looks after: a planning line (the machine the board shows and the
 * ones it carries, such as the Jumbo's small, medium and large) is one machine on the floor.
 */
export interface FloorLine {
  /** The line's own machine. */
  readonly code: string;
  readonly description: string;
  /** Every machine on the line, the line's own first. */
  readonly machines: ReadonlyArray<{ readonly code: string; readonly description: string }>;
}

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
    /** The machines of a machine's planning line, its own first; NotFound for no machine. */
    readonly line: (machineCode: string) => Effect.Effect<FloorLine, NotFound>;
    /** The timers on the machines of one line, paused ones included, oldest first. */
    readonly runningOn: (line: FloorLine) => Effect.Effect<ReadonlyArray<ProductionTimer>>;
    /**
     * The operator's run order for today: `operationIds` first, in that order, then the rest of
     * the day's list as it was. The whole list is planned for today, behind ones included.
     */
    readonly reorder: (
      machineCode: string,
      operationIds: ReadonlyArray<number>,
    ) => Effect.Effect<void, NotFound | InvalidState>;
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
                 t.booking_id AS "bookingId", t.discarded, t.multi_op AS "multiOp",
                 (SELECT coalesce(json_agg(json_build_object('code', h.code,
                           'name', coalesce(nullif(h.description, ''), h.code))
                           ORDER BY array_position(t.helper_codes, h.code)), '[]')
                  FROM reference_codes h
                  WHERE h.kind = 'operator' AND h.code = ANY (t.helper_codes)) AS helpers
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
        `.pipe(
          Effect.flatMap(decodeJobs),
          Effect.map((found) =>
            found.map((job) => new FloorJob({ ...job, jobNotes: shopFloorNotes(job.jobNotes) })),
          ),
          Effect.orDie,
        );

      const line = Effect.fn("FloorRepo.line")(function* (code: string) {
        // One level, as the planning board draws it: a machine is on its resource's line.
        const rows = yield* sql`
          SELECT m.code, m.description, m.code = r.resource AS head
          FROM (SELECT coalesce(planning_resource_code, code) AS resource
                FROM machines WHERE code = ${code}) r
          JOIN machines m ON coalesce(m.planning_resource_code, m.code) = r.resource
          ORDER BY m.code = r.resource DESC, m.planning_seq NULLS LAST, m.code
        `.pipe(Effect.flatMap(decodeLine), Effect.orDie);
        const head = rows.find((r) => r.head);
        if (!head) return yield* new NotFound({ entity: "Machine", key: code });
        return {
          code: head.code,
          description: head.description,
          machines: rows.map(({ code, description }) => ({ code, description })),
        } satisfies FloorLine;
      });

      const codesOf = (found: FloorLine) => sql.in(found.machines.map((m) => m.code));

      const runningOn = (found: FloorLine) =>
        timers(sql.and([sql`t.stopped_at IS NULL`, sql`t.machine_code IN ${codesOf(found)}`]));

      const machine = Effect.fn("FloorRepo.machine")(function* (code: string) {
        const today = businessDate();
        // One round of queries: the timed jobs are found by the running timers' operations,
        // not by waiting for the timers first.
        const found = yield* line(code);
        const [running, timed, planned, [output], notices] = yield* Effect.all(
          [
            runningOn(found),
            jobs(
              sql.and([
                // Not `o.id IN (SELECT …)`: with this many joins Postgres then reads every job
                // step there has ever been, where an array is looked up in the primary key.
                sql`o.id = ANY(ARRAY(SELECT job_operation_id FROM production_timers
                             WHERE machine_code IN ${codesOf(found)} AND stopped_at IS NULL))`,
              ]),
            ),
            jobs(
              sql.and([
                sql`o.machine_code IN ${codesOf(found)}`,
                sql`o.planned_on <= ${today}::date + ${UPCOMING_DAYS}::int`,
                sql`o.completed_at IS NULL`,
                sql`w.status IN ('open', 'in_progress')`,
                sql.literal(IN_HOUSE),
              ]),
            ),
            sql`
              WITH steps AS (
                SELECT o.wo_no, sum(b.good_qty) AS good, sum(b.scrap_qty) AS scrap,
                       sum(b.setup_hours) AS setup, sum(b.run_hours) AS run, sum(b.down_hours) AS down
                FROM production_bookings b
                JOIN job_operations o ON o.id = b.job_operation_id
                WHERE o.machine_code IN ${codesOf(found)}
                  AND ${sql.literal(plantDay("b.booked_at"))} = ${today}::date
                GROUP BY o.wo_no, o.id
              )
              -- A job with two steps here (cut, then stripped) makes its boxes once.
              SELECT (SELECT coalesce(sum(made.good), 0) FROM
                        (SELECT max(s.good) AS good FROM steps s GROUP BY s.wo_no) made
                     )::float8 AS "goodQty",
                     coalesce(sum(scrap), 0)::float8 AS "scrapQty",
                     coalesce(sum(setup), 0)::float8 AS "setupHours",
                     coalesce(sum(run), 0)::float8 AS "runHours",
                     coalesce(sum(down), 0)::float8 AS "downHours",
                     count(DISTINCT wo_no)::int AS jobs,
                     (SELECT count(*) FROM job_operations f
                      WHERE f.machine_code IN ${codesOf(found)}
                        AND f.completed_at IS NOT NULL
                        AND ${sql.literal(plantDay("f.completed_at"))} = ${today}::date
                     )::int AS finished
              FROM steps
            `.pipe(Effect.flatMap(decodeOutput), Effect.orDie),
            sql`
              SELECT ${sql.literal(NOTICE_COLUMNS)}
              FROM floor_notices n
              LEFT JOIN auth_user u ON u.id = n.sent_by
              WHERE ${sql.literal(SHOWING)}
                AND (n.machine_codes IS NULL OR ${found.code} = ANY (n.machine_codes))
                AND NOT EXISTS (SELECT 1 FROM floor_notice_reads r
                                WHERE r.notice_id = n.id AND r.machine_code = ${found.code})
              ORDER BY n.sent_at, n.id
            `.pipe(Effect.flatMap(decodeNotices), Effect.orDie),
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
          machines: found.machines,
          today,
          timer,
          timedJob: timer === null ? null : (timedJobs[0] ?? null),
          timers: running,
          timedJobs,
          jobs: shippedLast(planned.filter((j) => j.plannedOn! <= today)),
          upcoming: shippedLast(planned.filter((j) => j.plannedOn! > today)),
          output: output!,
          notices,
        });
      });

      const job = Effect.fn("FloorRepo.job")(function* (machineCode: string, woNo: number) {
        const found = yield* line(machineCode);
        const onLine = (code: string) => found.machines.some((m) => m.code === code);
        const name = found.code;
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
        const here = ours.filter((s) => onLine(s.machineCode));
        const next = here.find((s) => !s.complete);
        if (next) return (yield* jobs(sql.and([sql`o.id = ${next.id}`])))[0]!;
        if (here.length > 0) return yield* refuse(`job ${woNo} is finished on ${name}`);
        if (steps.some((s) => s.outside && !s.complete && onLine(s.machineCode))) {
          return yield* refuse(`a supplier does that step of job ${woNo}`);
        }
        const elsewhere = [...new Set(ours.filter((s) => !s.complete).map((s) => s.machineCode))];
        return yield* refuse(
          `job ${woNo} does not run on ${name}${
            elsewhere.length > 0 ? `; it is routed to ${elsewhere.join(", ")}` : ""
          }`,
        );
      });

      const timer = Effect.fn("FloorRepo.timer")(function* (id: number) {
        const [row] = yield* timers(sql.and([sql`t.id = ${id}`]));
        if (!row) return yield* new NotFound({ entity: "ProductionTimer", key: String(id) });
        return row;
      });

      const reorder = Effect.fn("FloorRepo.reorder")(function* (
        machineCode: string,
        operationIds: ReadonlyArray<number>,
      ) {
        const today = businessDate();
        const found = yield* line(machineCode);
        const refuse = (message: string) =>
          new InvalidState({ entity: "Machine", key: found.code, message });
        if (new Set(operationIds).size !== operationIds.length) {
          return yield* refuse("a job is listed more than once");
        }
        yield* Effect.gen(function* () {
          // Today's list as the tablet shows it: still to do, planned today or behind. Locked in
          // id order, as planning locks steps, so neither holds what the other waits for.
          const day = yield* sql`
            WITH locked AS (
              SELECT o.id, o.wo_no AS "woNo", o.seq, o.planned_on::text AS "plannedOn",
                     o.sequence_on_day AS "sequenceOnDay"
              FROM job_operations o
              JOIN works_orders w ON w.wo_no = o.wo_no
              WHERE o.machine_code IN ${codesOf(found)} AND o.completed_at IS NULL
                AND w.status IN ('open', 'in_progress') AND o.planned_on <= ${today}::date
                AND ${sql.literal(IN_HOUSE)}
              ORDER BY o.id
              FOR UPDATE OF o
            )
            SELECT * FROM locked ORDER BY "plannedOn", "sequenceOnDay" NULLS LAST, "woNo", seq
          `.pipe(Effect.flatMap(decodeDay), Effect.orDie);
          const byId = new Map(day.map((row) => [row.id, row]));
          const missing = operationIds.find((id) => !byId.has(id));
          if (missing !== undefined) {
            return yield* refuse(
              `that job is no longer on today's list for ${found.code}; the list has changed, so look again. Other days are planning's`,
            );
          }
          const given = new Set(operationIds);
          const order = [...operationIds, ...day.filter((r) => !given.has(r.id)).map((r) => r.id)];
          // The list is sorted by day before its order, so the whole list is planned for today:
          // otherwise a job left from an earlier day would jump back ahead of the order saved.
          const changed = order
            .map((id, i) => ({ id, place: i + 1, was: byId.get(id)! }))
            .filter((r) => r.was.plannedOn !== today || r.was.sequenceOnDay !== r.place);
          if (changed.length === 0) return;
          yield* sql`
            UPDATE job_operations o SET planned_on = ${today}::date, sequence_on_day = x.place
            FROM unnest(${changed.map((r) => r.id)}::int[],
                        ${changed.map((r) => r.place)}::int[]) AS x(id, place)
            WHERE o.id = x.id
          `.pipe(Effect.orDie);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      return FloorRepo.of({
        reorder,
        machine,
        job,
        timer,
        running: timers(sql.and([sql`t.stopped_at IS NULL`])),
        line,
        runningOn,
      });
    }),
  );
}
