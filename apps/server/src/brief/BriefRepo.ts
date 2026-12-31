import {
  BRIEF_COMPLETED_DAYS,
  BRIEF_DELIVERY_DAYS,
  BRIEF_NOTE_LENGTH,
  BRIEF_PERMISSIONS,
  BRIEF_PLAN_DAYS,
  BRIEF_ROWS,
  BriefBoardShortage,
  type BriefDeliveryAtRisk,
  BriefFinishingLate,
  BriefJobSheet,
  BriefLateArrival,
  BriefLateLine,
  BriefMovedLine,
  BriefOverdueJob,
  BriefOverduePurchaseOrder,
  type BriefOverloadedDay,
  BriefTask,
  BUSINESS_TIME_ZONE,
  type IsoDate,
  JobBoard,
  type JobsAtRisk,
  type OperationsBrief,
  type OperationsBriefInput,
  type StaffUser,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays, ProductionCalendar } from "../production/Calendar.ts";
import { JOB_BOARD_JSON } from "../production/jobBoardSql.ts";
import { lateArrivalsSql } from "../production/lateArrivals.ts";
import { IN_HOUSE } from "../production/outworkSql.ts";
import { ESTIMATED_HOURS, JOB_RUSH, MADE_QTY, WORKS_ORDER_JOINS } from "../production/rows.ts";
import { ON_PLAN } from "../production/shippedOut.ts";
import { NEXT_PLACE } from "../production/stepSql.ts";
import { EXPECTED_ON } from "../purchasing/expectedOn.ts";
import { DATE_MOVE_JSON, MOVABLE_LINE, MOVED_LINES } from "../sales/dateMoves.ts";
import { nextDueOn } from "../sales/deliveries.ts";
import { ScheduleRepo } from "../transport/ScheduleRepo.ts";

/** Job `w` is outstanding. */
const OUTSTANDING = "w.status IN ('open', 'in_progress')";

/**
 * Operation `o` of outstanding job `w` is work still to do on our machines: what the planning
 * board puts on its rows (`WorksOrderRepo.schedule`) and in Arrears.
 */
const STEP_TO_DO = `(o.completed_at IS NULL AND ${IN_HOUSE})`;

/** Earliest planned day of a step of job `w` still to do, as the Production list shows it. */
const PLANNED_ON = `(
  SELECT min(o.planned_on) FROM job_operations o
  WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL)`;

/** `JobFields` of job `w`, with `WORKS_ORDER_JOINS`. */
const JOB_COLUMNS = `
  w.wo_no AS "woNo", w.status, c.code AS "customerCode", c.name AS "customerName",
  coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
  l.order_no AS "orderNo", p.part_no AS "partNo", s.item_no AS "specNo",
  coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
    AS description,
  w.quantity::float8 AS quantity, w.due_on::text AS "dueOn", ${JOB_RUSH} AS rush,
  ${MOVABLE_LINE("l")} AS "movableLineId", ${DATE_MOVE_JSON("l")} AS "dateMove"`;

/** Planned hours this close to a machine's are within them: sums of fractions are not exact. */
const HOURS_TOLERANCE = 1e-6;
const hours = (value: number) => Math.round(value * 100) / 100;

const Total = { total: Schema.Int };
const decodeTasks = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...BriefTask.fields,
      ...Total,
      list: Schema.Literals(["overdue", "dueToday", "recentlyCompleted"]),
    }),
  ),
);
const decodeOverdueJobs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefOverdueJob.fields, ...Total })),
);
const decodeFinishingLate = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefFinishingLate.fields, ...Total })),
);
const decodeArrivesLate = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefLateArrival.fields, ...Total })),
);
const decodeLateLines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefLateLine.fields, ...Total })),
);
const decodeMoved = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefMovedLine.fields, ...Total, untold: Schema.Int })),
);
const decodeShortages = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefBoardShortage.fields, ...Total })),
);
const decodeJobSheets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefJobSheet.fields, ...Total })),
);
const decodePurchaseOrders = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...BriefOverduePurchaseOrder.fields, ...Total })),
);
const decodeLoads = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      machineCode: Schema.String,
      machineName: Schema.String,
      day: Schema.String,
      operationCount: Schema.Int,
      plannedHours: Schema.Number,
    }),
  ),
);

/** Rows that each carry how many there are in all, as a list of the brief. */
const listed = <Row extends { readonly total: number }>(rows: ReadonlyArray<Row>) => ({
  count: rows[0]?.total ?? 0,
  rows: rows.map(({ total: _total, ...row }) => row),
});

/**
 * The operations brief (domain `Brief.ts`). Each section is one statement (the machines' hours
 * take two more), built from the SQL the screens it agrees with use: the planning board, the
 * Production list and plan, the delivery schedule and the dashboard's queues.
 */
export class BriefRepo extends Context.Service<
  BriefRepo,
  {
    /** `user`: whose tasks, and whose permissions decide the sections. */
    readonly brief: (
      user: StaffUser,
      input: OperationsBriefInput,
    ) => Effect.Effect<OperationsBrief>;
    /** The brief's late jobs on their own: those that will be, and those that are. */
    readonly jobsAtRisk: (input: OperationsBriefInput) => Effect.Effect<JobsAtRisk>;
  }
>()("rl-one/brief/BriefRepo") {
  static readonly layer = Layer.effect(
    BriefRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calendar = yield* ProductionCalendar;
      const deliveries = yield* ScheduleRepo;

      const tasks = Effect.fn("BriefRepo.tasks")(function* (
        asOf: IsoDate,
        email: string,
        limit: number,
      ) {
        const note = (column: string) =>
          sql.literal(`CASE WHEN length(${column}) > ${BRIEF_NOTE_LENGTH}
                            THEN left(${column}, ${BRIEF_NOTE_LENGTH}) || '…' ELSE ${column} END`);
        // A plant day as an instant: completed_at is one.
        const dayStart = (day: IsoDate) =>
          sql`(${day}::timestamp AT TIME ZONE ${BUSINESS_TIME_ZONE})`;
        const rows = yield* sql`
          WITH mine AS (
            SELECT t.*, CASE WHEN t.completed_at IS NOT NULL THEN 'recentlyCompleted'
                             WHEN t.due_on < ${asOf}::date THEN 'overdue'
                             ELSE 'dueToday' END AS list
            FROM crm_tasks t
            WHERE t.assigned_to = ${email.toLowerCase()}
              AND ((t.completed_at IS NULL AND t.due_on <= ${asOf}::date)
                   OR (t.completed_at >= ${dayStart(addDays(asOf, -BRIEF_COMPLETED_DAYS))}
                       AND t.completed_at < ${dayStart(addDays(asOf, 1))}))
          ),
          placed AS (
            SELECT m.*, count(*) OVER (PARTITION BY m.list)::int AS total,
                   row_number() OVER (PARTITION BY m.list
                                      ORDER BY m.completed_at DESC, m.due_on, m.id) AS place
            FROM mine m
          )
          SELECT t.list, t.total, t.id, t.customer_code AS "customerCode",
                 c.name AS "customerName", s.item_no AS "specNo",
                 v.description AS "specDescription", q.quote_no AS "quoteNo",
                 q.reference AS "quoteReference", t.task_type_code AS "taskTypeCode",
                 coalesce(nullif(tt.description, ''), t.task_type_code) AS "taskType",
                 t.due_on::text AS "dueOn", ${note("t.notes")} AS notes,
                 t.completed_at AS "completedAt",
                 ${note("t.completion_note")} AS "completionNote"
          FROM placed t
          JOIN customers c ON c.code = t.customer_code
          LEFT JOIN specs s ON s.id = t.spec_id
          LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          LEFT JOIN quotes q ON q.id = t.quote_id
          LEFT JOIN reference_codes tt ON tt.kind = 'crm_task_type' AND tt.code = t.task_type_code
          WHERE t.place <= ${limit}
          ORDER BY t.list, t.place
        `.pipe(Effect.flatMap(decodeTasks), Effect.orDie);
        const of = (list: (typeof rows)[number]["list"]) =>
          listed(rows.filter((r) => r.list === list).map(({ list: _list, ...row }) => row));
        return {
          overdue: of("overdue"),
          dueToday: of("dueToday"),
          recentlyCompleted: of("recentlyCompleted"),
        };
      });

      const overdueJobs = Effect.fn("BriefRepo.overdueJobs")(function* (
        asOf: IsoDate,
        limit: number,
      ) {
        const rows = yield* sql`
          WITH hit AS (
            SELECT w.wo_no, count(*) OVER ()::int AS total FROM works_orders w
            WHERE ${sql.literal(ON_PLAN)} AND w.due_on < ${asOf}::date
            ORDER BY w.due_on, w.wo_no LIMIT ${limit}
          )
          SELECT hit.total, ${sql.literal(JOB_COLUMNS)},
                 ${asOf}::date - w.due_on AS "daysLate", ${sql.literal(MADE_QTY)} AS "madeQty",
                 ${sql.literal(NEXT_PLACE)} AS "nextMachineCode",
                 ${sql.literal(PLANNED_ON)}::text AS "plannedOn"
          FROM hit JOIN works_orders w ON w.wo_no = hit.wo_no ${sql.literal(WORKS_ORDER_JOINS)}
          ORDER BY w.due_on, w.wo_no
        `.pipe(Effect.flatMap(decodeOverdueJobs), Effect.orDie);
        return listed(rows);
      });

      const finishingLate = Effect.fn("BriefRepo.finishingLate")(function* (
        asOf: IsoDate,
        limit: number,
        /** Leaves out jobs already overdue. */
        notYetDue = false,
      ) {
        const rows = yield* sql`
          WITH hit AS (
            SELECT w.wo_no, f.planned_on, f.machine_code, f.planned_on - w.due_on AS days,
                   w.due_on < ${asOf}::date AS overdue, count(*) OVER ()::int AS total
            FROM works_orders w
            CROSS JOIN LATERAL (
              SELECT o.planned_on, o.machine_code FROM job_operations o
              WHERE o.wo_no = w.wo_no AND o.planned_on > w.due_on AND ${sql.literal(STEP_TO_DO)}
              ORDER BY o.planned_on DESC, o.seq DESC LIMIT 1
            ) f
            WHERE ${sql.literal(ON_PLAN)}
              ${notYetDue ? sql`AND w.due_on >= ${asOf}::date` : sql``}
            ORDER BY overdue, days DESC, w.wo_no LIMIT ${limit}
          )
          SELECT hit.total, ${sql.literal(JOB_COLUMNS)},
                 hit.planned_on::text AS "plannedFinishOn", hit.machine_code AS "lastMachineCode",
                 hit.days AS "daysAfterDue", hit.overdue
          FROM hit JOIN works_orders w ON w.wo_no = hit.wo_no ${sql.literal(WORKS_ORDER_JOINS)}
          ORDER BY hit.overdue, hit.days DESC, w.wo_no
        `.pipe(Effect.flatMap(decodeFinishingLate), Effect.orDie);
        return listed(rows);
      });

      /** Jobs planned to run before their board, or work a supplier has, is due in. */
      const arrivesLate = Effect.fn("BriefRepo.arrivesLate")(function* (limit: number) {
        const rows = yield* sql`
          SELECT count(*) OVER ()::int AS total, ${sql.literal(JOB_COLUMNS)},
                 a.waits_for AS "waitsFor", a.po_no AS "poNo", a.expected_on::text AS "expectedOn",
                 a.machine_code AS "machineCode", a.planned_on::text AS "plannedOn",
                 a.expected_on - a.planned_on AS "daysLate"
          FROM ${sql.literal(lateArrivalsSql())} a
          JOIN works_orders w ON w.wo_no = a.wo_no ${sql.literal(WORKS_ORDER_JOINS)}
          ORDER BY a.planned_on, a.wo_no, a.waits_for LIMIT ${limit}
        `.pipe(Effect.flatMap(decodeArrivesLate), Effect.orDie);
        return listed(rows);
      });

      /**
       * Open order lines no outstanding job makes: those past the date of their next delivery on
       * `asOf`, or, `ahead`, those due later whose goods are expected after they are due.
       */
      const lateLines = Effect.fn("BriefRepo.lateLines")(function* (
        asOf: IsoDate,
        limit: number,
        ahead: boolean,
      ) {
        const late = ahead ? sql`po.expected_on - due.on_day` : sql`${asOf}::date - due.on_day`;
        const rows = yield* sql`
          SELECT count(*) OVER ()::int AS total, l.order_no AS "orderNo", l.line_no AS "lineNo",
                 l.id AS "salesOrderLineId", so.customer_code AS "customerCode",
                 c.name AS "customerName",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), p.description, '') AS description,
                 (l.quantity - l.despatched_qty)::float8 AS outstanding,
                 due.on_day::text AS "dueOn", l.rush,
                 ${sql.literal(MOVABLE_LINE("l"))} AS "movableLineId", ${late} AS "daysLate",
                 po.po_no AS "poNo", po.expected_on::text AS "expectedOn",
                 (SELECT max(mw.wo_no) FROM works_orders mw
                  WHERE mw.sales_order_line_id = l.id AND mw.status = 'complete') AS "madeWoNo"
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN customers c ON c.code = so.customer_code
          JOIN parts p ON p.id = l.part_id
          CROSS JOIN LATERAL (SELECT ${sql.literal(nextDueOn("l"))} AS on_day) due
          LEFT JOIN LATERAL (
            SELECT pol.po_no, ${sql.literal(EXPECTED_ON("pol"))} AS expected_on
            FROM purchase_order_lines pol JOIN purchase_orders pox ON pox.po_no = pol.po_no
            WHERE pol.sales_order_line_id = l.id AND pox.status = 'open'
              AND pol.status IN ('open', 'part_received')
            ORDER BY expected_on DESC, pol.po_no DESC LIMIT 1
          ) po ON true
          WHERE l.status = 'open' AND so.status = 'open' AND l.quantity > l.despatched_qty
            AND l.id NOT IN (
              SELECT coalesce(job_line_id(w.sales_order_line_id, w.split_from_wo_no), 0)
              FROM works_orders w WHERE ${sql.literal(OUTSTANDING)})
            AND ${
              ahead
                ? sql`due.on_day >= ${asOf}::date AND po.expected_on > due.on_day`
                : sql`due.on_day < ${asOf}::date`
            }
          ORDER BY "daysLate" DESC, l.order_no, l.line_no LIMIT ${limit}
        `.pipe(Effect.flatMap(decodeLateLines), Effect.orDie);
        return listed(rows);
      });

      /** Order lines due later than we first promised, those nobody told the customer of first. */
      const movedLines = Effect.fn("BriefRepo.movedLines")(function* (limit: number) {
        const rows = yield* sql`
          SELECT x.*, count(*) OVER ()::int AS total,
                 count(*) FILTER (WHERE x."dateMove" ->> 'customerToldOn' IS NULL) OVER ()::int
                   AS untold
          FROM (${sql.literal(MOVED_LINES)}) x
          ORDER BY x."dateMove" ->> 'customerToldOn' IS NOT NULL, x."dateMove" ->> 'dueOn',
                   x."orderNo", x."lineNo", x."callOffSeq"
          LIMIT ${limit}
        `.pipe(Effect.flatMap(decodeMoved), Effect.orDie);
        return {
          ...listed(rows.map(({ untold: _, ...row }) => row)),
          untold: rows[0]?.untold ?? 0,
        };
      });

      /**
       * The planning board's rows past their hours: a machine's load is its own steps and those
       * of the machines planned on it, against its own calendar.
       */
      const overloadedDays = Effect.fn("BriefRepo.overloadedDays")(function* (
        asOf: IsoDate,
        limit: number,
      ) {
        const to = addDays(asOf, BRIEF_PLAN_DAYS - 1);
        const loads = yield* sql`
          SELECT r.code AS "machineCode", r.description AS "machineName",
                 o.planned_on::text AS day, count(*)::int AS "operationCount",
                 sum(${sql.literal(ESTIMATED_HOURS)})::float8 AS "plannedHours"
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          JOIN machines m ON m.code = o.machine_code
          JOIN machines r ON r.code = coalesce(m.planning_resource_code, m.code)
          WHERE o.planned_on BETWEEN ${asOf}::date AND ${to}::date
            AND ${sql.literal(ON_PLAN)} AND ${sql.literal(STEP_TO_DO)}
          GROUP BY r.code, o.planned_on
          ORDER BY o.planned_on, r.code
        `.pipe(Effect.flatMap(decodeLoads), Effect.orDie);
        const view = yield* calendar.view([...new Set(loads.map((l) => l.machineCode))], asOf, to);
        const over = loads.flatMap((load): ReadonlyArray<BriefOverloadedDay> => {
          const info = view.day(load.machineCode, load.day);
          const closed = info.hours <= 0;
          if (!closed && load.plannedHours <= info.hours + HOURS_TOLERANCE) return [];
          return [
            {
              problem: closed ? "closed" : "over_capacity",
              ...load,
              day: load.day as IsoDate,
              plannedHours: hours(load.plannedHours),
              capacityHours: info.hours,
              overHours: hours(load.plannedHours - info.hours),
              catchUp: info.catchUp,
            },
          ];
        });
        return { count: over.length, rows: over.slice(0, limit) };
      });

      const boardShortages = Effect.fn("BriefRepo.boardShortages")(function* (
        asOf: IsoDate,
        nextWorkingDay: IsoDate,
        limit: number,
      ) {
        const rows = yield* sql`
          -- The jobs planned first, then each one's board, once (OFFSET 0): left to choose,
          -- Postgres works out every open job's board, and again for each test of it below.
          WITH hit AS MATERIALIZED (
            SELECT w.wo_no, n.machine_code, n.planned_on
            FROM works_orders w
            CROSS JOIN LATERAL (
              SELECT o.machine_code, o.planned_on FROM job_operations o
              WHERE o.wo_no = w.wo_no AND ${sql.literal(STEP_TO_DO)}
              ORDER BY o.planned_on NULLS LAST, o.seq LIMIT 1
            ) n
            WHERE ${sql.literal(ON_PLAN)}
              AND n.planned_on BETWEEN ${asOf}::date AND ${nextWorkingDay}::date
          )
          SELECT x.*, count(*) OVER ()::int AS total FROM (
            SELECT ${sql.literal(JOB_COLUMNS)}, hit.machine_code AS "nextMachineCode",
                   hit.planned_on::text AS "plannedOn", ${sql.literal(JOB_BOARD_JSON)} AS board
            FROM hit JOIN works_orders w ON w.wo_no = hit.wo_no ${sql.literal(WORKS_ORDER_JOINS)}
            OFFSET 0
          ) x
          WHERE x.board IS NOT NULL AND NOT (x.board ->> 'inStock')::boolean
          ORDER BY x."plannedOn", x."dueOn", x."woNo" LIMIT ${limit}
        `.pipe(Effect.flatMap(decodeShortages), Effect.orDie);
        return listed(
          rows.map((row) => {
            // The board status says late as of today; the brief, as of its own day.
            const { state, dueOn } = row.board;
            if (dueOn === null || (state !== "late" && state !== "ordered")) return row;
            return {
              ...row,
              board: new JobBoard({ ...row.board, state: dueOn < asOf ? "late" : "ordered" }),
            };
          }),
        );
      });

      const deliveriesAtRisk = Effect.fn("BriefRepo.deliveriesAtRisk")(function* (
        asOf: IsoDate,
        limit: number,
      ) {
        const rows = yield* deliveries.atRisk({
          from: asOf,
          to: addDays(asOf, BRIEF_DELIVERY_DAYS),
          limit,
        });
        return {
          count: rows[0]?.total ?? 0,
          rows: rows.map(
            (r): BriefDeliveryAtRisk => ({
              problems: [
                ...(r.covered ? [] : (["short_of_stock"] as const)),
                ...(r.onOurTrips && r.tripNo === null ? (["no_trip"] as const) : []),
              ],
              orderNo: r.orderNo,
              lineNo: r.lineNo,
              callOffSeq: r.callOffSeq,
              dueOn: r.dueOn,
              customerCode: r.customerCode,
              customerName: r.customerName,
              customerPo: r.customerPo,
              partNo: r.partNo,
              description: r.description,
              quantity: r.quantity,
              lineOutstandingQty: r.lineOutstandingQty,
              allocatedStock: r.allocatedStock,
              freeStock: r.freeStock,
              deliveryMethod: r.deliveryMethod,
              tripNo: r.tripNo,
              tripDate: r.tripDate,
              woNo: r.worksOrderNo,
              jobStatus: r.jobStatus as BriefDeliveryAtRisk["jobStatus"],
            }),
          ),
        };
      });

      /** The lines `latePurchaseOrderLines` counts (`QueueRepo`). */
      const overduePurchaseOrders = Effect.fn("BriefRepo.overduePurchaseOrders")(function* (
        asOf: IsoDate,
        limit: number,
      ) {
        const rows = yield* sql`
          SELECT count(*) OVER ()::int AS total, l.po_no AS "poNo", l.line_no AS "lineNo",
                 su.code AS "supplierCode", su.name AS "supplierName",
                 coalesce(pt.kind, 'other') AS kind, po.category, pt.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(pt.description, ''), v.description, '')
                   AS description,
                 l.unit_code AS "unitCode", l.quantity::float8 AS quantity,
                 greatest(l.quantity - l.received_qty, 0)::float8 AS "outstandingQty",
                 ex.on_day::text AS "dueOn", ${asOf}::date - ex.on_day AS "daysLate",
                 l.acknowledged_at IS NOT NULL AS acknowledged,
                 coalesce(w.wo_no, lw.wo_no) AS "woNo",
                 coalesce(sol.order_no, wsol.order_no, po.sales_order_no) AS "orderNo"
          FROM purchase_order_lines l
          JOIN purchase_orders po ON po.po_no = l.po_no
          JOIN suppliers su ON su.code = po.supplier_code
          LEFT JOIN parts pt ON pt.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = pt.spec_version_id
          LEFT JOIN works_orders w ON w.wo_no = l.works_order_no
          -- Bought for an order line: the line's job, as the board status counts it.
          LEFT JOIN works_orders lw ON l.works_order_no IS NULL
                                   AND lw.sales_order_line_id = l.sales_order_line_id
          LEFT JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
          LEFT JOIN sales_order_lines wsol ON wsol.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          CROSS JOIN LATERAL (SELECT ${sql.literal(EXPECTED_ON("l"))} AS on_day) ex
          WHERE l.status IN ('open', 'part_received') AND po.status = 'open'
            AND ex.on_day < ${asOf}::date
          ORDER BY ex.on_day, l.po_no, l.line_no LIMIT ${limit}
        `.pipe(Effect.flatMap(decodePurchaseOrders), Effect.orDie);
        return listed(rows);
      });

      /** The Production list's "Job sheets to print", of the jobs needed by the next working day. */
      const outstandingJobSheets = Effect.fn("BriefRepo.outstandingJobSheets")(function* (
        asOf: IsoDate,
        nextWorkingDay: IsoDate,
        limit: number,
      ) {
        const rows = yield* sql`
          WITH hit AS (
            SELECT w.wo_no, pl.planned_on, least(pl.planned_on, w.due_on) AS needed_on,
                   count(*) OVER ()::int AS total
            FROM works_orders w
            CROSS JOIN LATERAL (SELECT ${sql.literal(PLANNED_ON)} AS planned_on) pl
            WHERE ${sql.literal(ON_PLAN)} AND w.job_sheet_printed_at IS NULL
              AND least(pl.planned_on, w.due_on) <= ${nextWorkingDay}::date
            ORDER BY needed_on, w.due_on, w.wo_no LIMIT ${limit}
          )
          SELECT hit.total, ${sql.literal(JOB_COLUMNS)}, hit.planned_on::text AS "plannedOn",
                 ${sql.literal(NEXT_PLACE)} AS "nextMachineCode",
                 w.due_on < ${asOf}::date AS overdue
          FROM hit JOIN works_orders w ON w.wo_no = hit.wo_no ${sql.literal(WORKS_ORDER_JOINS)}
          ORDER BY hit.needed_on, w.due_on, w.wo_no
        `.pipe(Effect.flatMap(decodeJobSheets), Effect.orDie);
        return listed(rows);
      });

      const brief = Effect.fn("BriefRepo.brief")(function* (
        user: StaffUser,
        { asOf, limit = BRIEF_ROWS }: OperationsBriefInput,
      ) {
        // No machine has the code "": its calendar is the plant's own.
        const nextWorkingDay = yield* calendar.nextWorkingDay("", asOf, { after: true });
        const section = <A>(name: keyof typeof BRIEF_PERMISSIONS, read: Effect.Effect<A>) =>
          user.can(BRIEF_PERMISSIONS[name]) ? read : Effect.succeed(null);
        const sections = yield* Effect.all(
          {
            tasks: section("tasks", tasks(asOf, user.email, limit)),
            overdueJobs: section("overdueJobs", overdueJobs(asOf, limit)),
            planFlags: section(
              "planFlags",
              Effect.all(
                {
                  finishingLate: finishingLate(asOf, limit),
                  overloadedDays: overloadedDays(asOf, limit),
                },
                { concurrency: "unbounded" },
              ),
            ),
            boardShortages: section("boardShortages", boardShortages(asOf, nextWorkingDay, limit)),
            deliveriesAtRisk: section("deliveriesAtRisk", deliveriesAtRisk(asOf, limit)),
            overduePurchaseOrders: section(
              "overduePurchaseOrders",
              overduePurchaseOrders(asOf, limit),
            ),
            outstandingJobSheets: section(
              "outstandingJobSheets",
              outstandingJobSheets(asOf, nextWorkingDay, limit),
            ),
          },
          { concurrency: "unbounded" },
        );
        return { asOf, nextWorkingDay, ...sections };
      });

      const jobsAtRisk = Effect.fn("BriefRepo.jobsAtRisk")(function* ({
        asOf,
        limit = BRIEF_ROWS,
      }: OperationsBriefInput) {
        return yield* Effect.all(
          {
            willBeLate: finishingLate(asOf, limit, true),
            overdue: overdueJobs(asOf, limit),
            arrivesLate: arrivesLate(limit),
            willBeLateLines: lateLines(asOf, limit, true),
            overdueLines: lateLines(asOf, limit, false),
            moved: movedLines(limit),
          },
          { concurrency: "unbounded" },
        );
      });

      return BriefRepo.of({ brief, jobsAtRisk });
    }),
  );
}
