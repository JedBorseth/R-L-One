import {
  type AnswerFloorProblemInput,
  BUSINESS_TIME_ZONE,
  businessDate,
  CurrentUser,
  FLOOR_PROBLEM_TYPE_LABELS,
  FLOOR_PROBLEM_TYPES,
  FloorProblem,
  FloorProblemMachine,
  FloorProblemPerson,
  FloorProblemRecipients,
  FloorProblemSettings,
  type FloorProblemType,
  InvalidState,
  type ListFloorProblemsInput,
  MachineFloorProblems,
  NotFound,
  type ReportFloorProblemInput,
  ROLES,
  type Role,
  type SetFloorProblemRecipientsInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { canOpen, staffWhere } from "../notifications/recipients.ts";
import { BOARD_KINDS } from "../production/rows.ts";
import { actorId } from "../shared/Actor.ts";
import { FloorRepo } from "./FloorRepo.ts";

const name = (alias: string) => `coalesce(nullif(${alias}.name, ''), ${alias}.email)`;

/** Select list for a problem `f` as a `FloorProblem`. */
const PROBLEM_SQL = `
  SELECT f.id, f.problem_type AS type, f.status, f.stopped,
         f.machine_code AS "machineCode", m.description AS "machineDescription",
         o.machine_code AS "stepMachineCode", f.job_operation_id AS "operationId",
         f.wo_no AS "woNo", c.name AS "customerName", p.part_no AS "partNo",
         CASE WHEN w.wo_no IS NOT NULL THEN
           coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
         END AS description,
         f.operator_code AS "operatorCode",
         CASE WHEN f.operator_code IS NOT NULL THEN
           coalesce(nullif(op.description, ''), f.operator_code)
         END AS "operatorName",
         f.supplier_code AS "supplierCode", su.name AS "supplierName", f.po_no AS "poNo",
         f.tooling_number AS "toolingNumber", f.note, f.attachment_id AS "attachmentId",
         coalesce(${name("ru")}, '') AS "reportedByName", f.reported_at AS "reportedAt",
         ${name("seu")} AS "seenByName", f.seen_at AS "seenAt",
         ${name("fu")} AS "fixedByName", f.fixed_at AS "fixedAt",
         f.reply, ${name("rpu")} AS "repliedByName", f.alerted
  FROM floor_problems f
  JOIN machines m ON m.code = f.machine_code
  LEFT JOIN job_operations o ON o.id = f.job_operation_id
  LEFT JOIN works_orders w ON w.wo_no = f.wo_no
  LEFT JOIN parts p ON p.id = w.part_id
  LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders so ON so.order_no = l.order_no
  LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
  LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = f.operator_code
  LEFT JOIN suppliers su ON su.code = f.supplier_code
  LEFT JOIN auth_user ru ON ru.id = f.reported_by
  LEFT JOIN auth_user seu ON seu.id = f.seen_by
  LEFT JOIN auth_user fu ON fu.id = f.fixed_by
  LEFT JOIN auth_user rpu ON rpu.id = f.replied_by`;

/** Steps that are not a machine: issuing material and booking to stock. */
const NOT_MACHINES = "('ISM', 'BTS')";

/** How long the office list keeps fixed problems. */
const FIXED_DAYS = 30;

const decodeProblems = Schema.decodeUnknownEffect(Schema.Array(FloorProblem));
const decodeMachines = Schema.decodeUnknownEffect(Schema.Array(FloorProblemMachine));
const decodeRecipientRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      type: Schema.String,
      email: Schema.NullOr(Schema.String),
      name: Schema.NullOr(Schema.String),
      role: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeStep = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      operationId: Schema.Int,
      woNo: Schema.Int,
      machineCode: Schema.String,
      dieId: Schema.NullOr(Schema.Int),
      dieRef: Schema.NullOr(Schema.String),
      plateId: Schema.NullOr(Schema.Int),
      plateRef: Schema.NullOr(Schema.String),
      poNo: Schema.NullOr(Schema.Int),
      supplierCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeState = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, status: Schema.String })),
);
const decodeUsers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.String, email: Schema.String })),
);

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

/**
 * Problems reported from the shop floor tablets (domain FloorProblem.ts): operators report from
 * the machine's tablet, the people set for each kind are alerted on the bell, the office answers
 * Seen or Fixed with a short reply, and managers turn it on line by line.
 */
export class FloorProblems extends Context.Service<
  FloorProblems,
  {
    readonly forMachine: (machineCode: string) => Effect.Effect<MachineFloorProblems, NotFound>;
    readonly report: (
      input: ReportFloorProblemInput,
    ) => Effect.Effect<FloorProblem, NotFound | InvalidState, CurrentUser>;
    readonly list: (input: ListFloorProblemsInput) => Effect.Effect<ReadonlyArray<FloorProblem>>;
    readonly answer: (
      input: AnswerFloorProblemInput,
    ) => Effect.Effect<FloorProblem, NotFound | InvalidState, CurrentUser>;
    readonly settings: Effect.Effect<FloorProblemSettings>;
    readonly setOn: (
      machineCode: string,
      on: boolean,
    ) => Effect.Effect<FloorProblemSettings, NotFound, CurrentUser>;
    readonly setRecipients: (
      input: SetFloorProblemRecipientsInput,
    ) => Effect.Effect<FloorProblemSettings, InvalidState>;
  }
>()("rl-one/floor/FloorProblems") {
  static readonly layer = Layer.effect(
    FloorProblems,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const floor = yield* FloorRepo;
      const notifications = yield* NotificationRepo;

      const problems = (where: ReturnType<typeof sql.and>, order: string) =>
        sql`
          ${sql.literal(PROBLEM_SQL)}
          WHERE ${where}
          ORDER BY ${sql.literal(order)}
          LIMIT 500
        `.pipe(Effect.flatMap(decodeProblems), Effect.orDie);

      const one = Effect.fn("FloorProblems.one")(function* (id: number) {
        const [row] = yield* problems(sql.and([sql`f.id = ${id}`]), "f.id");
        if (!row) return yield* new NotFound({ entity: "FloorProblem", key: String(id) });
        return row;
      });

      const isOn = (code: string) =>
        sql`SELECT 1 AS one FROM floor_problem_machines WHERE machine_code = ${code}`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const forMachine = Effect.fn("FloorProblems.forMachine")(function* (machineCode: string) {
        const line = yield* floor.line(machineCode);
        const today = businessDate();
        const [on, rows] = yield* Effect.all(
          [
            isOn(line.code),
            problems(
              sql.and([
                sql`f.machine_code = ${line.code}`,
                sql`(f.status <> 'fixed'
                     OR (f.fixed_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date = ${today}::date)`,
              ]),
              "f.reported_at DESC, f.id DESC",
            ),
          ],
          { concurrency: "unbounded" },
        );
        return new MachineFloorProblems({ machineCode: line.code, on, problems: rows });
      });

      /**
       * Who a kind of problem alerts: the people set for it and everyone holding a role set for
       * it, or whoever runs the plant (Admin, Manager and Production) when nobody is; never a disabled account or someone who can't open
       * jobs. Whoever reported it is told too if they are set for it: a tablet's account is
       * rarely set, and someone trying it out sees that it works.
       */
      const recipientsOf = (type: FloorProblemType) =>
        Effect.gen(function* () {
          const set = sql`
            (u.id IN (SELECT fr.user_id FROM floor_problem_recipients fr
                      WHERE fr.problem_type = ${type} AND fr.user_id IS NOT NULL)
             OR EXISTS (SELECT 1 FROM staff_roles sr
                        JOIN floor_problem_recipients fr
                          ON fr.role = sr.role AND fr.problem_type = ${type}
                        WHERE sr.user_id = u.id))`;
          const fallback = sql`
            (NOT EXISTS (SELECT 1 FROM floor_problem_recipients fr WHERE fr.problem_type = ${type})
             AND EXISTS (SELECT 1 FROM staff_roles sr
                         WHERE sr.user_id = u.id AND sr.role IN ('admin', 'manager', 'production')))`;
          const staff = yield* staffWhere(sql, sql`(${set} OR ${fallback})`);
          return staff
            .filter((person) => canOpen("job", person))
            .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
        });

      const report = Effect.fn("FloorProblems.report")(function* (input: ReportFloorProblemInput) {
        const user = yield* CurrentUser;
        const line = yield* floor.line(input.machineCode);
        const refuse = (message: string) =>
          new InvalidState({ entity: "FloorProblem", key: line.code, message });
        if (!(yield* isOn(line.code))) {
          return yield* refuse(`${line.code} does not take problem reports yet`);
        }
        const [step] = yield* sql`
          SELECT o.id AS "operationId", o.wo_no AS "woNo", o.machine_code AS "machineCode",
                 (SELECT t.id FROM tooling t
                  WHERE t.kind = 'die' AND t.condition <> 'retired' AND coalesce(v.die_cut, false)
                    AND upper(t.number) = upper(btrim(v.die_ref))) AS "dieId",
                 CASE WHEN coalesce(v.die_cut, false) THEN nullif(btrim(coalesce(v.die_ref, '')), '')
                 END AS "dieRef",
                 (SELECT t.id FROM tooling t
                  WHERE t.kind = 'plate' AND t.condition <> 'retired'
                    AND upper(t.number) = upper(btrim(v.print_ref))) AS "plateId",
                 nullif(btrim(coalesce(v.print_ref, '')), '') AS "plateRef",
                 bp.po_no AS "poNo", bp.supplier_code AS "supplierCode"
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          LEFT JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          -- The job's board, when it was bought for the job: the PO line received first, else the
          -- latest one.
          LEFT JOIN LATERAL (
            SELECT bl.po_no, po.supplier_code
            FROM purchase_order_lines bl
            JOIN purchase_orders po ON po.po_no = bl.po_no
            JOIN parts bpp ON bpp.id = bl.part_id
            WHERE bpp.kind IN ${sql.literal(BOARD_KINDS)} AND bl.status <> 'cancelled'
              AND ((bl.works_order_no = w.wo_no AND bl.job_operation_id IS NULL)
                   OR (w.sales_order_line_id IS NOT NULL
                       AND bl.sales_order_line_id = w.sales_order_line_id))
            ORDER BY (bl.received_qty > 0) DESC, bl.po_no DESC
            LIMIT 1
          ) bp ON true
          WHERE o.id = ${input.operationId}
        `.pipe(Effect.flatMap(decodeStep), Effect.orDie);
        if (!step) {
          return yield* new NotFound({ entity: "JobOperation", key: String(input.operationId) });
        }
        if (!line.machines.some((m) => m.code === step.machineCode)) {
          return yield* refuse(`job ${step.woNo} does not run on ${line.code}`);
        }
        if (input.attachmentId !== undefined) {
          const photo = yield* sql`
            SELECT 1 AS one FROM attachments WHERE id = ${input.attachmentId} AND wo_no = ${step.woNo}
          `.pipe(Effect.orDie);
          if (photo.length === 0) return yield* refuse(`that photo is not on job ${step.woNo}`);
        }
        const operatorCode = input.operatorCode?.trim() || null;
        if (operatorCode !== null) {
          const known = yield* sql`
            SELECT 1 AS one FROM reference_codes WHERE kind = 'operator' AND code = ${operatorCode}
          `.pipe(Effect.orDie);
          if (known.length === 0) return yield* refuse(`there is no operator ${operatorCode}`);
        }

        const tool =
          input.type === "die"
            ? { id: step.dieId, number: step.dieRef }
            : input.type === "plate"
              ? { id: step.plateId, number: step.plateRef }
              : { id: null, number: null };
        const board = input.type === "board";
        const recipients = yield* recipientsOf(input.type);
        const note = input.note?.trim() ?? "";

        const [row] = yield* sql<{ id: number }>`
          INSERT INTO floor_problems (problem_type, stopped, machine_code, job_operation_id, wo_no,
                                      operator_code, supplier_code, po_no, tooling_id,
                                      tooling_number, note, attachment_id, alerted, reported_by)
          VALUES (${input.type}, ${input.stopped}, ${line.code}, ${step.operationId}, ${step.woNo},
                  ${operatorCode}, ${board ? step.supplierCode : null},
                  ${board ? step.poNo : null}, ${tool.id}, ${tool.number}, ${note},
                  ${input.attachmentId ?? null},
                  ${recipients.map((r) => r.name || r.email)}::text[], ${user.id})
          RETURNING id
        `.pipe(Effect.orDie);
        const problem = yield* one(row!.id);

        const details = [
          FLOOR_PROBLEM_TYPE_LABELS[problem.type],
          problem.stopped ? "machine stopped" : "still running",
          problem.operatorName,
          problem.supplierName &&
            `${problem.supplierName}${problem.poNo ? ` PO ${problem.poNo}` : ""}`,
          problem.toolingNumber &&
            `${problem.type === "die" ? "die" : "plate"} ${problem.toolingNumber}`,
          problem.attachmentId !== null ? "photo" : null,
        ]
          .filter(Boolean)
          .join(" · ");
        yield* notifications.notify(
          recipients.map((person) => ({
            userId: person.id,
            kind: "problem" as const,
            actorId: user.id,
            actorName: user.name || user.email,
            recordKind: "job" as const,
            recordKey: String(step.woNo),
            recordLabel: `Job ${step.woNo} · ${problem.stepMachineCode ?? line.code}`,
            path: `/floor-problems?problem=${problem.id}`,
            commentId: null,
            excerpt: excerptOf(note === "" ? details : `${details}: ${note}`),
          })),
        );
        return problem;
      });

      const list = Effect.fn("FloorProblems.list")(function* (input: ListFloorProblemsInput) {
        if (input.woNo !== undefined) {
          return yield* problems(
            sql.and([sql`f.wo_no = ${input.woNo}`]),
            "f.reported_at DESC, f.id DESC",
          );
        }
        return input.show === "fixed"
          ? yield* problems(
              sql.and([
                sql`f.status = 'fixed'`,
                sql`f.fixed_at > now() - make_interval(days => ${FIXED_DAYS})`,
              ]),
              "f.fixed_at DESC, f.id DESC",
            )
          : yield* problems(
              sql.and([sql`f.status <> 'fixed'`]),
              "f.stopped DESC, f.reported_at, f.id",
            );
      });

      const answer = Effect.fn("FloorProblems.answer")(function* (input: AnswerFloorProblemInput) {
        const userId = yield* actorId;
        const id = input.problemId;
        const reply = input.reply?.trim() ?? "";
        yield* Effect.gen(function* () {
          const [row] = yield* sql`
            SELECT id, status FROM floor_problems WHERE id = ${id} FOR UPDATE
          `.pipe(Effect.flatMap(decodeState), Effect.orDie);
          if (!row) return yield* new NotFound({ entity: "FloorProblem", key: String(id) });
          if (row.status === "fixed") {
            return yield* new InvalidState({
              entity: "FloorProblem",
              key: String(id),
              message: "the problem is already fixed",
            });
          }
          yield* sql`
            UPDATE floor_problems
            SET status = ${input.status},
                seen_by = coalesce(seen_by, ${userId}), seen_at = coalesce(seen_at, now()),
                fixed_by = ${input.status === "fixed" ? userId : null},
                fixed_at = ${input.status === "fixed" ? sql`now()` : sql`NULL`},
                reply = ${reply === "" ? sql`reply` : reply},
                replied_by = ${reply === "" ? sql`replied_by` : userId}
            WHERE id = ${id}
          `.pipe(Effect.orDie);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* one(id);
      });

      const settings = Effect.gen(function* () {
        const [machines, rows] = yield* Effect.all(
          [
            sql`
              SELECT m.code AS "machineCode", m.description,
                     fm.machine_code IS NOT NULL AS "on",
                     fm.turned_on_at AS "turnedOnAt", ${sql.literal(name("u"))} AS "turnedOnByName"
              FROM machines m
              LEFT JOIN floor_problem_machines fm ON fm.machine_code = m.code
              LEFT JOIN auth_user u ON u.id = fm.turned_on_by
              WHERE m.active AND m.code = coalesce(m.planning_resource_code, m.code)
                AND m.code NOT IN ${sql.literal(NOT_MACHINES)}
              ORDER BY m.planning_seq NULLS LAST, m.code
            `.pipe(Effect.flatMap(decodeMachines), Effect.orDie),
            sql`
              SELECT fr.problem_type AS type, u.email, ${sql.literal(name("u"))} AS name, fr.role
              FROM floor_problem_recipients fr
              LEFT JOIN auth_user u ON u.id = fr.user_id
              ORDER BY coalesce(nullif(u.name, ''), u.email), fr.role
            `.pipe(Effect.flatMap(decodeRecipientRows), Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        return new FloorProblemSettings({
          machines,
          recipients: FLOOR_PROBLEM_TYPES.map((type) => {
            const mine = rows.filter((r) => r.type === type);
            return new FloorProblemRecipients({
              type,
              people: mine.flatMap((r) =>
                r.email === null
                  ? []
                  : [new FloorProblemPerson({ email: r.email, name: r.name ?? r.email })],
              ),
              roles: ROLES.filter((role) => mine.some((r) => r.role === role)),
            });
          }),
        });
      }).pipe(Effect.withSpan("FloorProblems.settings"));

      const setOn = Effect.fn("FloorProblems.setOn")(function* (machineCode: string, on: boolean) {
        const line = yield* floor.line(machineCode);
        const userId = yield* actorId;
        yield* (
          on
            ? sql`
                INSERT INTO floor_problem_machines (machine_code, turned_on_by)
                VALUES (${line.code}, ${userId})
                ON CONFLICT (machine_code) DO NOTHING
              `
            : sql`DELETE FROM floor_problem_machines WHERE machine_code = ${line.code}`
        ).pipe(Effect.orDie);
        return yield* settings;
      });

      const setRecipients = Effect.fn("FloorProblems.setRecipients")(function* (
        input: SetFloorProblemRecipientsInput,
      ) {
        const emails = [...new Set(input.emails.map((e) => e.trim().toLowerCase()))];
        const users =
          emails.length === 0
            ? []
            : yield* sql`
                SELECT id, lower(email) AS email FROM auth_user WHERE lower(email) IN ${sql.in(emails)}
              `.pipe(Effect.flatMap(decodeUsers), Effect.orDie);
        const missing = emails.filter((e) => !users.some((u) => u.email === e));
        if (missing.length > 0) {
          return yield* new InvalidState({
            entity: "FloorProblemRecipients",
            key: input.type,
            message: `${missing.join(", ")} has not signed in to RL One yet`,
          });
        }
        const roles = [...new Set(input.roles)].filter(isRole);
        yield* Effect.gen(function* () {
          yield* sql`DELETE FROM floor_problem_recipients WHERE problem_type = ${input.type}`;
          for (const u of users) {
            yield* sql`
              INSERT INTO floor_problem_recipients (problem_type, user_id)
              VALUES (${input.type}, ${u.id})
            `;
          }
          for (const role of roles) {
            yield* sql`
              INSERT INTO floor_problem_recipients (problem_type, role)
              VALUES (${input.type}, ${role})
            `;
          }
        }).pipe(sql.withTransaction, Effect.orDie);
        return yield* settings;
      });

      return FloorProblems.of({
        forMachine,
        report,
        list,
        answer,
        settings,
        setOn,
        setRecipients,
      });
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
