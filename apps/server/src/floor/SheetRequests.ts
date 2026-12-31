import {
  BUSINESS_TIME_ZONE,
  businessDate,
  type CurrentUser,
  ForkliftBoard,
  ForkliftJob,
  ForkliftMachine,
  InvalidState,
  MachineSheetRequests,
  NotFound,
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
import { FloorRepo } from "./FloorRepo.ts";

/** Steps that are not a machine: issuing material and booking to stock. */
const NOT_MACHINES = "('ISM', 'BTS')";

/** How far ahead the Forklift screen looks for what is next on a line. */
const UPCOMING_DAYS = 14;

/** How many steps the Forklift screen lists as next on each line. */
const NEXT_PER_LINE = 5;

const name = (alias: string) => `coalesce(nullif(${alias}.name, ''), ${alias}.email)`;

/** Select list for a sheet request `r` as a `SheetRequest`. */
const REQUEST_SQL = `
  SELECT r.id, r.kind, r.machine_code AS "machineCode", m.description AS "machineDescription",
         o.machine_code AS "stepMachineCode", r.job_operation_id AS "operationId",
         r.wo_no AS "woNo", c.name AS "customerName", p.part_no AS "partNo",
         CASE WHEN w.wo_no IS NOT NULL THEN
           coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
         END AS description,
         CASE WHEN s.id IS NULL THEN '{}'::integer[] ELSE item_flag_ids(s.id) END AS "flagIds",
         r.quantity::float8 AS quantity, r.sheet_width_16ths AS "sheetWidth16ths",
         r.sheet_length_16ths AS "sheetLength16ths", r.grade, r.flute_code AS "fluteCode",
         r.from_machine_code AS "fromMachineCode", r.status,
         coalesce(${name("ru")}, '') AS "requestedByName", r.requested_at AS "requestedAt",
         r.needed_at AS "neededAt",
         ${name("tu")} AS "takenByName", r.taken_at AS "takenAt",
         ${name("du")} AS "deliveredByName", r.delivered_at AS "deliveredAt",
         ${name("cu")} AS "cancelledByName", r.cancelled_at AS "cancelledAt"
  FROM sheet_requests r
  JOIN machines m ON m.code = r.machine_code
  LEFT JOIN job_operations o ON o.id = r.job_operation_id
  LEFT JOIN works_orders w ON w.wo_no = r.wo_no
  LEFT JOIN parts p ON p.id = w.part_id
  LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  LEFT JOIN specs s ON s.id = v.spec_id
  LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders so ON so.order_no = l.order_no
  LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
  LEFT JOIN auth_user ru ON ru.id = r.requested_by
  LEFT JOIN auth_user tu ON tu.id = r.taken_by
  LEFT JOIN auth_user du ON du.id = r.delivered_by
  LEFT JOIN auth_user cu ON cu.id = r.cancelled_by`;

/**
 * When the board job `w` still has on order is expected, as Purchasing › Expected deliveries
 * has it: the ETA the office set, else the line's due date. The board lines are those the
 * job's board status counts (`OPEN_BOARD_LINES`), with something still to come.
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

/** Select list for an operation `o` of job `w` (`WORKS_ORDER_JOINS`) as a `ForkliftJob`. */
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
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(RawJob));
const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(SheetRequest));
const decodeMachines = Schema.decodeUnknownEffect(Schema.Array(SheetRequestMachine));
const decodeLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ code: Schema.String, description: Schema.String, on: Schema.Boolean }),
  ),
);
const decodeTimers = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      line: Schema.String,
      operationId: Schema.Int,
      kind: TimerKind,
      startedAt: Schema.Date,
      paused: Schema.Boolean,
      operatorName: Schema.String,
    }),
  ),
);
const decodeNext = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ line: Schema.String, operationId: Schema.Int })),
);
const decodeState = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      status: Schema.String,
      machineCode: Schema.String,
      woNo: Schema.NullOr(Schema.Int),
    }),
  ),
);

/**
 * Sheets for what is left to run on a step, from the job's sheets: a guide, as good as the
 * counts booked. Null for a later step (it needs the work of the machine before) and a job with
 * no board.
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

/**
 * Sheet requests (domain SheetRequest.ts): operators ask the forklift from the machine's
 * tablet, drivers take and deliver on the Forklift screen, and managers turn it on line by line.
 */
export class SheetRequests extends Context.Service<
  SheetRequests,
  {
    readonly forMachine: (machineCode: string) => Effect.Effect<MachineSheetRequests, NotFound>;
    readonly request: (
      input: RequestSheetsInput,
    ) => Effect.Effect<SheetRequest, NotFound | InvalidState, CurrentUser>;
    readonly cancel: (
      requestId: number,
    ) => Effect.Effect<SheetRequest, NotFound | InvalidState, CurrentUser>;
    readonly take: (
      requestId: number,
    ) => Effect.Effect<SheetRequest, NotFound | InvalidState, CurrentUser>;
    readonly deliver: (
      requestId: number,
    ) => Effect.Effect<SheetRequest, NotFound | InvalidState, CurrentUser>;
    readonly board: Effect.Effect<ForkliftBoard>;
    readonly machines: Effect.Effect<ReadonlyArray<SheetRequestMachine>>;
    readonly setOn: (
      machineCode: string,
      on: boolean,
    ) => Effect.Effect<ReadonlyArray<SheetRequestMachine>, NotFound, CurrentUser>;
  }
>()("rl-one/floor/SheetRequests") {
  static readonly layer = Layer.effect(
    SheetRequests,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const floor = yield* FloorRepo;

      const requests = (where: ReturnType<typeof sql.and>) =>
        sql`
          ${sql.literal(REQUEST_SQL)}
          WHERE ${where}
          ORDER BY r.requested_at DESC, r.id DESC
        `.pipe(Effect.flatMap(decodeRequests), Effect.orDie);

      const one = Effect.fn("SheetRequests.one")(function* (id: number) {
        const [row] = yield* requests(sql.and([sql`r.id = ${id}`]));
        if (!row) return yield* new NotFound({ entity: "SheetRequest", key: String(id) });
        return row;
      });

      const jobs = (where: ReturnType<typeof sql.and>) =>
        sql`
          SELECT ${sql.literal(JOB_COLUMNS)}
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          WHERE ${where}
        `.pipe(
          Effect.flatMap(decodeJobs),
          Effect.map((rows) => rows.map(withSheetsNeeded)),
          Effect.orDie,
        );

      const isOn = (code: string) =>
        sql`SELECT 1 AS one FROM sheet_request_machines WHERE machine_code = ${code}`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const forMachine = Effect.fn("SheetRequests.forMachine")(function* (machineCode: string) {
        const line = yield* floor.line(machineCode);
        const today = businessDate();
        const [on, rows] = yield* Effect.all(
          [
            isOn(line.code),
            requests(
              sql.and([
                sql`r.machine_code = ${line.code}`,
                sql`(r.status IN ('requested', 'on_the_way')
                     OR (r.requested_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date = ${today}::date)`,
              ]),
            ),
          ],
          { concurrency: "unbounded" },
        );
        return new MachineSheetRequests({ machineCode: line.code, on, requests: rows });
      });

      const request = Effect.fn("SheetRequests.request")(function* (input: RequestSheetsInput) {
        const line = yield* floor.line(input.machineCode);
        const refuse = (message: string) =>
          new InvalidState({ entity: "SheetRequest", key: line.code, message });
        if (!(yield* isOn(line.code))) {
          return yield* refuse(`${line.code} does not take requests for the forklift yet`);
        }
        if (input.what === "load" && input.operationId === undefined) {
          return yield* refuse("say which job the load is for");
        }
        let job: ForkliftJob | null = null;
        if (input.operationId !== undefined) {
          const [found] = yield* jobs(sql.and([sql`o.id = ${input.operationId}`]));
          if (!found) {
            return yield* new NotFound({ entity: "JobOperation", key: String(input.operationId) });
          }
          if (!line.machines.some((m) => m.code === found.machineCode)) {
            return yield* refuse(`job ${found.woNo} does not run on ${line.code}`);
          }
          job = found;
        }
        const kind =
          input.what !== "load" ? input.what : job?.fromMachineCode != null ? "work" : "sheets";
        const userId = yield* actorId;
        const created = yield* sql
          .withTransaction(
            Effect.gen(function* () {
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
            }),
          )
          .pipe(Effect.orDie);
        if (created === null) {
          return yield* refuse(
            job === null
              ? "that is already asked for and waiting for a driver"
              : `job ${job.woNo} already has a request waiting for a driver`,
          );
        }
        return yield* one(created);
      });

      /** Moves a request on, refusing a move its status does not allow. */
      const move = (
        id: number,
        from: ReadonlyArray<string>,
        set: (userId: string) => Effect.Effect<unknown, unknown>,
        doing: string,
      ) =>
        Effect.gen(function* () {
          const userId = yield* actorId;
          const [row] = yield* sql`
            SELECT id, status, machine_code AS "machineCode", wo_no AS "woNo"
            FROM sheet_requests WHERE id = ${id} FOR UPDATE
          `.pipe(Effect.flatMap(decodeState), Effect.orDie);
          if (!row) return yield* new NotFound({ entity: "SheetRequest", key: String(id) });
          if (!from.includes(row.status)) {
            return yield* new InvalidState({
              entity: "SheetRequest",
              key: String(id),
              message: `the request is ${row.status.replace(/_/g, " ")}, so it cannot be ${doing}`,
            });
          }
          yield* set(userId).pipe(Effect.orDie);
          return yield* one(id);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

      const cancel = (id: number) =>
        move(
          id,
          ["requested", "on_the_way"],
          (userId) => sql`
            UPDATE sheet_requests
            SET status = 'cancelled', cancelled_by = ${userId}, cancelled_at = now()
            WHERE id = ${id}
          `,
          "cancelled",
        );

      const take = (id: number) =>
        move(
          id,
          ["requested"],
          (userId) => sql`
            UPDATE sheet_requests
            SET status = 'on_the_way', taken_by = ${userId}, taken_at = now()
            WHERE id = ${id}
          `,
          "taken",
        );

      // A driver can deliver without pressing Got it first: it counts as taken then.
      const deliver = (id: number) =>
        move(
          id,
          ["requested", "on_the_way"],
          (userId) => sql`
            UPDATE sheet_requests
            SET status = 'delivered', delivered_by = ${userId}, delivered_at = now(),
                taken_by = coalesce(taken_by, ${userId}), taken_at = coalesce(taken_at, now())
            WHERE id = ${id}
          `,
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
            `.pipe(Effect.flatMap(decodeLines), Effect.orDie),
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
            `.pipe(Effect.flatMap(decodeTimers), Effect.orDie),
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
            `.pipe(Effect.flatMap(decodeNext), Effect.orDie),
            requests(
              sql.and([
                // Board or work for a step that is done, or a job that was cancelled, is not
                // wanted any more; its pallets and scrap still have to go.
                sql`((r.status IN ('requested', 'on_the_way')
                      AND (r.kind NOT IN ('sheets', 'work') OR r.wo_no IS NULL
                           OR (w.status IN ('open', 'in_progress') AND o.completed_at IS NULL)))
                     OR coalesce(r.delivered_at, r.cancelled_at) > now() - interval '2 hours')`,
              ]),
            ),
          ],
          { concurrency: "unbounded" },
        );
        const ids = [
          ...new Set([...timers.map((t) => t.operationId), ...nextIds.map((n) => n.operationId)]),
        ];
        const found = ids.length === 0 ? [] : yield* jobs(sql.and([sql`o.id IN ${sql.in(ids)}`]));
        const byId = new Map(found.map((j) => [j.operationId, j]));
        const machines = lines.flatMap((line) => {
          const running = timers.flatMap((t) => {
            const job = byId.get(t.operationId);
            return t.line === line.code && job
              ? [
                  {
                    kind: t.kind,
                    startedAt: t.startedAt,
                    paused: t.paused,
                    operatorName: t.operatorName,
                    job,
                  },
                ]
              : [];
          });
          const next = nextIds.flatMap((n) => {
            const job = byId.get(n.operationId);
            return n.line === line.code && job ? [job] : [];
          });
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
        return new ForkliftBoard({ today, requests: open, machines });
      });

      const machines = sql`
        SELECT m.code AS "machineCode", m.description, sm.machine_code IS NOT NULL AS "on",
               sm.turned_on_at AS "turnedOnAt", ${sql.literal(name("u"))} AS "turnedOnByName"
        FROM machines m
        LEFT JOIN sheet_request_machines sm ON sm.machine_code = m.code
        LEFT JOIN auth_user u ON u.id = sm.turned_on_by
        WHERE m.active AND m.code = coalesce(m.planning_resource_code, m.code)
          AND m.code NOT IN ${sql.literal(NOT_MACHINES)}
        ORDER BY m.planning_seq NULLS LAST, m.code
      `.pipe(Effect.flatMap(decodeMachines), Effect.orDie);

      const setOn = Effect.fn("SheetRequests.setOn")(function* (machineCode: string, on: boolean) {
        const line = yield* floor.line(machineCode);
        const userId = yield* actorId;
        yield* (
          on
            ? sql`
                INSERT INTO sheet_request_machines (machine_code, turned_on_by)
                VALUES (${line.code}, ${userId})
                ON CONFLICT (machine_code) DO NOTHING
              `
            : sql`DELETE FROM sheet_request_machines WHERE machine_code = ${line.code}`
        ).pipe(Effect.orDie);
        return yield* machines;
      });

      return SheetRequests.of({
        forMachine,
        request,
        cancel,
        take,
        deliver,
        board,
        machines,
        setOn,
      });
    }),
  );
}
