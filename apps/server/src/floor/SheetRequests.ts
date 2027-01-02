import {
  BUSINESS_TIME_ZONE,
  businessDate,
  ForkliftBoard,
  ForkliftJob,
  ForkliftMachine,
  MachineSheetRequests,
  type RequestSheetsInput,
  SheetRequest,
  SheetRequestMachine,
  sheetsToBring,
  TimerKind,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { JOB_BOARD_JSON } from "../production/jobBoardSql.ts";
import { IN_HOUSE } from "../production/outworkSql.ts";
import {
  BOARD_KINDS,
  REMAINING_QTY,
  SHEET_COLUMNS,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";
import { shippedOut } from "../production/shippedOut.ts";
import { actorId } from "../shared/Actor.ts";
import { invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { FloorRepo } from "./FloorRepo.ts";
import {
  machineSwitch,
  NOT_MACHINES,
  nameOf,
  sentFromColumns,
  sentFromJoins,
} from "./machineSwitch.ts";

const UPCOMING_DAYS = 14;

const NEXT_PER_LINE = 5;

const REQUEST_SQL = `
  SELECT r.id, r.kind, ${sentFromColumns("r")},
         CASE WHEN s.id IS NULL THEN '{}'::integer[] ELSE item_flag_ids(s.id) END AS "flagIds",
         r.quantity::float8 AS quantity, r.sheet_width_16ths AS "sheetWidth16ths",
         r.sheet_length_16ths AS "sheetLength16ths", r.grade, r.flute_code AS "fluteCode",
         r.from_machine_code AS "fromMachineCode", r.status,
         coalesce(${nameOf("ru")}, '') AS "requestedByName", r.requested_at AS "requestedAt",
         r.needed_at AS "neededAt",
         ${nameOf("tu")} AS "takenByName", r.taken_at AS "takenAt",
         ${nameOf("du")} AS "deliveredByName", r.delivered_at AS "deliveredAt",
         ${nameOf("cu")} AS "cancelledByName", r.cancelled_at AS "cancelledAt"
  FROM sheet_requests r
  ${sentFromJoins("r")}
  LEFT JOIN specs s ON s.id = v.spec_id
  LEFT JOIN auth_user ru ON ru.id = r.requested_by
  LEFT JOIN auth_user tu ON tu.id = r.taken_by
  LEFT JOIN auth_user du ON du.id = r.delivered_by
  LEFT JOIN auth_user cu ON cu.id = r.cancelled_by`;

/**
 * When the board job `w` still has on order is expected, as Purchasing › Expected deliveries has
 * it.
 */
const BOARD_ETA_JSON = `(
  SELECT json_build_object('etaOn', coalesce(be.eta_on, bl.due_on)::text,
                           'etaPart', be.eta_part,
                           'confirmed', coalesce(be.confirmed, false),
                           'poNo', bl.po_no)
  FROM purchase_order_lines bl
  JOIN parts bp ON bp.id = bl.part_id
  LEFT JOIN po_line_etas be ON be.po_line_id = bl.id
  WHERE bl.status IN ('open', 'part_received') AND bl.quantity > bl.received_qty
    AND bp.kind IN ${BOARD_KINDS}
    AND ((bl.works_order_no = w.wo_no AND bl.job_operation_id IS NULL)
         OR (w.sales_order_line_id IS NOT NULL AND bl.sales_order_line_id = w.sales_order_line_id))
    AND coalesce(be.eta_on, bl.due_on) IS NOT NULL
  ORDER BY coalesce(be.eta_on, bl.due_on), bl.po_no
  LIMIT 1)`;

/** The in-house machine of the step before operation `o`, if it is a later step. */
const FROM_MACHINE = `(
  SELECT fo.machine_code FROM job_operations fo
  WHERE fo.wo_no = o.wo_no AND fo.seq < o.seq AND fo.outside_process_code IS NULL
    AND fo.machine_code NOT IN ${NOT_MACHINES}
  ORDER BY fo.seq DESC LIMIT 1)`;

const JOB_COLUMNS = `
  o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
  o.planned_on::text AS "plannedOn", o.sequence_on_day AS "sequenceOnDay",
  o.planned_qty::float8 AS "plannedQty", o.booked_qty::float8 AS "bookedQty",
  ${REMAINING_QTY} AS "remainingQty", c.name AS "customerName", p.part_no AS "partNo",
  coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
    AS description,
  CASE WHEN s.id IS NULL THEN '{}'::integer[] ELSE item_flag_ids(s.id) END AS "flagIds",
  ${SHEET_COLUMNS},
  ${FROM_MACHINE} AS "fromMachineCode",
  ${JOB_BOARD_JSON} AS board,
  ${BOARD_ETA_JSON} AS "boardEta",
  (SELECT max(dr.delivered_at) FROM sheet_requests dr
   WHERE dr.job_operation_id = o.id AND dr.kind IN ('sheets', 'work')
     AND dr.status = 'delivered') AS "deliveredAt"`;

const RawJob = Schema.Struct({
  ...ForkliftJob.fields,
  sheetsNeeded: Schema.optionalKey(Schema.NullOr(Schema.Int)),
});
const readJobs = rowsAs(RawJob);
const readRequests = rowsAs(SheetRequest);
const readLines = rowsOf({ code: Schema.String, description: Schema.String, on: Schema.Boolean });
const readTimers = rowsOf({
  line: Schema.String,
  operationId: Schema.Int,
  kind: TimerKind,
  startedAt: Schema.Date,
  paused: Schema.Boolean,
  operatorName: Schema.String,
});
const readNext = rowsOf({ line: Schema.String, operationId: Schema.Int });

/**
 * A guide, as good as the counts booked. Null for a later step (it needs the work of the machine
 * before) and a job with no board.
 */
const withSheetsNeeded = (row: typeof RawJob.Type): ForkliftJob => {
  const { board, plannedQty, remainingQty, fromMachineCode } = row;
  const sheetsNeeded =
    fromMachineCode !== null ? null : sheetsToBring({ board, plannedQty, remainingQty });
  // Sheets come to the machine as they were bought; a later step's work is on press sheets.
  const size =
    sheetsNeeded !== null && board?.sheetWidth16ths && board.sheetLength16ths
      ? { sheetWidth16ths: board.sheetWidth16ths, sheetLength16ths: board.sheetLength16ths }
      : {};
  return new ForkliftJob({ ...row, ...size, sheetsNeeded });
};

/** Sheets and pallets asked of the forklift from the machines' tablets (domain SheetRequest.ts). */
export class SheetRequests extends Context.Service<SheetRequests>()("rl-one/floor/SheetRequests", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const floor = yield* FloorRepo;

    const { isOn, machines, setOn } = machineSwitch(
      sql,
      floor,
      "sheet_request_machines",
      SheetRequestMachine,
    );

    const requests = (where: Statement.Fragment) =>
      sql`
          ${sql.literal(REQUEST_SQL)}
          WHERE ${where}
          ORDER BY r.requested_at DESC, r.id DESC
        `.pipe(readRequests);

    const one = (id: number) =>
      requests(sql`r.id = ${id}`).pipe(oneOr(notFound("SheetRequest", id)));

    const jobs = (where: Statement.Fragment) =>
      sql`
          SELECT ${sql.literal(JOB_COLUMNS)}
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          WHERE ${where}
        `.pipe(
        readJobs,
        Effect.map((rows) => rows.map(withSheetsNeeded)),
      );

    const forMachine = Effect.fn("SheetRequests.forMachine")(function* (machineCode: string) {
      const line = yield* floor.line(machineCode);
      const today = businessDate();
      const [on, rows] = yield* Effect.all(
        [
          isOn(line.code),
          requests(
            sql`r.machine_code = ${line.code}
                AND (r.status IN ('requested', 'on_the_way')
                     OR (r.requested_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date = ${today}::date)`,
          ),
        ],
        { concurrency: "unbounded" },
      );
      return new MachineSheetRequests({ machineCode: line.code, on, requests: rows });
    });

    const request = Effect.fn("SheetRequests.request")(function* (input: RequestSheetsInput) {
      const line = yield* floor.line(input.machineCode);
      const refuse = (message: string) => invalidState("SheetRequest", line.code, message);
      if (!(yield* isOn(line.code))) {
        return yield* refuse(`${line.code} does not take requests for the forklift yet`);
      }
      if (input.what === "load" && input.operationId === undefined) {
        return yield* refuse("say which job the load is for");
      }
      let job: ForkliftJob | null = null;
      if (input.operationId !== undefined) {
        const { operationId } = input;
        job = yield* jobs(sql`o.id = ${operationId}`).pipe(
          oneOr(notFound("JobOperation", operationId)),
        );
        const { machineCode, woNo } = job;
        if (!line.machines.some((m) => m.code === machineCode)) {
          return yield* refuse(`job ${woNo} does not run on ${line.code}`);
        }
      }
      const kind =
        input.what !== "load" ? input.what : job?.fromMachineCode != null ? "work" : "sheets";
      const userId = yield* actorId;
      const created = yield* Effect.gen(function* () {
        // One waiting request of a kind per step (or per machine, with no job): a second
        // tap is refused until a driver has it. Then another load can be asked for.
        yield* sql`SELECT pg_advisory_xact_lock(hashtext('sheet_requests'), ${input.operationId ?? 0}::int)`;
        const waiting = yield* sql`
                SELECT id FROM sheet_requests
                WHERE machine_code = ${line.code} AND kind = ${kind} AND status = 'requested'
                  AND job_operation_id IS NOT DISTINCT FROM ${input.operationId ?? null}
              `;
        if (waiting.length > 0) return null;
        const quantity =
          kind === "sheets" ? job?.sheetsNeeded : kind === "work" ? job?.remainingQty : null;
        const board = kind === "sheets" ? (job?.board ?? null) : null;
        const [row] = yield* sql<{ id: number }>`
                INSERT INTO sheet_requests ${sql.insert({
                  kind,
                  machine_code: line.code,
                  job_operation_id: job?.operationId ?? null,
                  wo_no: job?.woNo ?? null,
                  quantity: quantity ?? null,
                  sheet_width_16ths: kind === "sheets" ? (job?.sheetWidth16ths ?? null) : null,
                  sheet_length_16ths: kind === "sheets" ? (job?.sheetLength16ths ?? null) : null,
                  grade: board?.grade ?? "",
                  flute_code: board?.fluteCode ?? null,
                  from_machine_code: kind === "work" ? (job?.fromMachineCode ?? null) : null,
                  requested_by: userId,
                })}
                RETURNING id
              `;
        yield* sql`
                UPDATE sheet_requests
                SET needed_at = requested_at + make_interval(mins => ${input.inMinutes})
                WHERE id = ${row!.id}
              `;
        return row!.id;
      }).pipe(atomic(sql));
      if (created === null) {
        return yield* refuse(
          job === null
            ? "that is already asked for and waiting for a driver"
            : `job ${job.woNo} already has a request waiting for a driver`,
        );
      }
      return yield* one(created);
    });

    const move = (
      id: number,
      from: ReadonlyArray<string>,
      set: (userId: string) => Statement.Fragment,
      doing: string,
    ) =>
      Effect.gen(function* () {
        const userId = yield* actorId;
        const { status } = yield* sql<{ status: string }>`
            SELECT status FROM sheet_requests WHERE id = ${id} FOR UPDATE
          `.pipe(oneOr(notFound("SheetRequest", id)));
        if (!from.includes(status)) {
          return yield* invalidState(
            "SheetRequest",
            id,
            `the request is ${status.replace(/_/g, " ")}, so it cannot be ${doing}`,
          );
        }
        yield* sql`UPDATE sheet_requests SET ${set(userId)} WHERE id = ${id}`;
        return yield* one(id);
      }).pipe(atomic(sql));

    const cancel = (id: number) =>
      move(
        id,
        ["requested", "on_the_way"],
        (userId) => sql`status = 'cancelled', cancelled_by = ${userId}, cancelled_at = now()`,
        "cancelled",
      );

    const take = (id: number) =>
      move(
        id,
        ["requested"],
        (userId) => sql`status = 'on_the_way', taken_by = ${userId}, taken_at = now()`,
        "taken",
      );

    // A driver can deliver without pressing Got it first: it counts as taken then.
    const deliver = (id: number) =>
      move(
        id,
        ["requested", "on_the_way"],
        (userId) => sql`
          status = 'delivered', delivered_by = ${userId}, delivered_at = now(),
          taken_by = coalesce(taken_by, ${userId}), taken_at = coalesce(taken_at, now())`,
        "delivered",
      );

    const board = Effect.gen(function* () {
      const today = businessDate();
      const lineOf = "coalesce(m.planning_resource_code, m.code)";
      const [lines, timers, nextIds, open] = yield* Effect.all(
        [
          // Every active line's own machine, in the planning board's order.
          sql`
              SELECT m.code, m.description,
                     EXISTS (SELECT 1 FROM sheet_request_machines sm WHERE sm.machine_code = m.code)
                       AS "on"
              FROM machines m
              WHERE m.active AND m.code = ${sql.literal(lineOf)}
                AND m.code NOT IN ${sql.literal(NOT_MACHINES)}
              ORDER BY m.planning_seq NULLS LAST, m.code
            `.pipe(readLines),
          sql`
              SELECT ${sql.literal(lineOf)} AS line, t.job_operation_id AS "operationId", t.kind,
                     t.started_at AS "startedAt",
                     EXISTS (SELECT 1 FROM production_timer_pauses pz
                             WHERE pz.timer_id = t.id AND pz.ended_at IS NULL) AS paused,
                     coalesce(nullif(op.description, ''), op.code) AS "operatorName"
              FROM production_timers t
              JOIN machines m ON m.code = t.machine_code
              JOIN reference_codes op ON op.kind = 'operator' AND op.code = t.operator_code
              WHERE t.stopped_at IS NULL
              ORDER BY t.started_at, t.id
            `.pipe(readTimers),
          // What runs next on each line, as its tablet orders it, the running steps left out.
          sql`
              SELECT x.line, x.id AS "operationId" FROM (
                SELECT ${sql.literal(lineOf)} AS line, o.id,
                       row_number() OVER (
                         PARTITION BY ${sql.literal(lineOf)}
                         ORDER BY o.planned_on > ${today}::date, ${sql.literal(shippedOut("w"))},
                                  o.planned_on, o.sequence_on_day NULLS LAST, o.wo_no, o.seq
                       ) AS n
                FROM job_operations o
                JOIN works_orders w ON w.wo_no = o.wo_no
                JOIN machines m ON m.code = o.machine_code
                WHERE o.planned_on <= ${today}::date + ${UPCOMING_DAYS}::int
                  AND o.completed_at IS NULL
                  AND w.status IN ('open', 'in_progress')
                  AND o.machine_code NOT IN ${sql.literal(NOT_MACHINES)}
                  AND ${sql.literal(IN_HOUSE)}
                  AND NOT EXISTS (SELECT 1 FROM production_timers rt
                                  WHERE rt.job_operation_id = o.id AND rt.stopped_at IS NULL)
              ) x
              WHERE x.n <= ${NEXT_PER_LINE}
              ORDER BY x.line, x.n
            `.pipe(readNext),
          // Board or work for a step that is done, or a job that was cancelled, is not wanted
          // any more; its pallets and scrap still have to go.
          requests(sql`
            (r.status IN ('requested', 'on_the_way')
             AND (r.kind NOT IN ('sheets', 'work') OR r.wo_no IS NULL
                  OR (w.status IN ('open', 'in_progress') AND o.completed_at IS NULL)))
            OR coalesce(r.delivered_at, r.cancelled_at) > now() - interval '2 hours'`),
        ],
        { concurrency: "unbounded" },
      );
      const ids = [
        ...new Set([...timers.map((t) => t.operationId), ...nextIds.map((n) => n.operationId)]),
      ];
      const found = ids.length === 0 ? [] : yield* jobs(sql`o.id IN ${sql.in(ids)}`);
      const byId = new Map(found.map((j) => [j.operationId, j]));
      const withJobs = <T extends { line: string; operationId: number }>(
        rows: ReadonlyArray<T>,
        code: string,
      ) =>
        rows.flatMap(({ line, operationId, ...row }) => {
          const job = byId.get(operationId);
          return line === code && job ? [{ ...row, job }] : [];
        });
      const shown = lines.flatMap((line) => {
        const running = withJobs(timers, line.code);
        const next = withJobs(nextIds, line.code).map((n) => n.job);
        if (!line.on && running.length === 0 && next.length === 0) return [];
        return [
          new ForkliftMachine({
            machineCode: line.code,
            description: line.description,
            requestsOn: line.on,
            running,
            next,
          }),
        ];
      });
      return new ForkliftBoard({ today, requests: open, machines: shown });
    });

    return {
      forMachine,
      request,
      cancel,
      take,
      deliver,
      board,
      machines,
      setOn: (machineCode: string, on: boolean) =>
        setOn(machineCode, on).pipe(Effect.andThen(machines)),
    };
  }),
}) {
  static readonly layer = Layer.effect(SheetRequests, SheetRequests.make);
}
