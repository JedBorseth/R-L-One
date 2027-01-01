import { type IsoDate, type JobSheet, NotFound, OrderLineJob } from "@rl-one/domain";
import { BOUGHT_TO_SIZE } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BOARD_JOBS_FROM, BOARD_LAST_DUE_ON, boardState } from "../queues/boardSql.ts";
import { type CalendarView, isOpenDay, PLANT, ProductionCalendar } from "./Calendar.ts";
import { JobSheetRepo } from "./JobSheetRepo.ts";
import { LATE_FINISH_JSON } from "./lateSteps.ts";
import { IN_HOUSE } from "./outworkSql.ts";
import { MADE_QTY, ORDER_SHIPPED } from "./rows.ts";
import { NEXT_PLACE, NEXT_STARTED } from "./stepSql.ts";

const LastMachine = Schema.Struct({ code: Schema.String, name: Schema.String });
const decodeJobs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...OrderLineJob.fields, lastMachine: Schema.NullOr(LastMachine) })),
);

/**
 * Whether nothing can finish on the day a job is due, by the calendar planning goes by
 * (`isOpenDay`): that of the machine its last step runs on, the plant's with no step of ours.
 * `dueClosedMachine` names the machine when it alone is closed and the plant works.
 */
const dueOnClosedDay = (
  view: CalendarView,
  machine: typeof LastMachine.Type | null,
  dueOn: IsoDate,
): Pick<OrderLineJob, "dueClosed" | "dueClosedMachine"> => {
  const info = view.day(machine?.code ?? PLANT, dueOn);
  if (isOpenDay(info)) return { dueClosed: null };
  return {
    dueClosed: info.holiday ? "holiday" : "closed",
    dueClosedMachine: machine !== null && isOpenDay(view.day(PLANT, dueOn)) ? machine.name : null,
  };
};

/**
 * The jobs made for a sales order's lines, read from the order (`orders.view`): the order's
 * Lines panel shows where each job has got, and opens its sheet without production access.
 * A job belongs to the order when it is made for one of its lines, is split from a job that is,
 * or is a component job of a kit job that is.
 */
export class OrderLineJobs extends Context.Service<
  OrderLineJobs,
  {
    readonly list: (orderNo: number, asOf: IsoDate) => Effect.Effect<ReadonlyArray<OrderLineJob>>;
    /** The job's sheet, if the job is the order's; NotFound otherwise, as for no job at all. */
    readonly sheet: (orderNo: number, woNo: number) => Effect.Effect<JobSheet, NotFound>;
  }
>()("rl-one/production/OrderLineJobs") {
  static readonly layer = Layer.effect(
    OrderLineJobs,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sheets = yield* JobSheetRepo;
      const calendar = yield* ProductionCalendar;

      const list = Effect.fn("OrderLineJobs.list")(function* (orderNo: number, asOf: IsoDate) {
        const jobs = yield* sql`
          SELECT w.wo_no AS "woNo", l.id AS "salesOrderLineId", w.kit_wo_no AS "kitWoNo",
                 w.split_from_wo_no AS "splitFrom",
                 p.part_no AS "partNo", w.status, w.quantity::float8 AS quantity,
                 w.due_on::text AS "dueOn", w.job_sheet_printed_at AS "jobSheetPrintedAt",
                 nx.code AS "nextMachineCode",
                 (SELECT nullif(m.description, '') FROM machines m WHERE m.code = nx.code)
                   AS "nextMachineName",
                 ${sql.literal(NEXT_STARTED)} AS "nextStarted",
                 EXISTS (SELECT 1 FROM job_operations ro WHERE ro.wo_no = w.wo_no) AS "hasRoute",
                 position(${BOUGHT_TO_SIZE}::text IN w.job_notes) > 0 AS "boughtToSize",
                 ${sql.literal(MADE_QTY)} AS "madeQty",
                 coalesce((SELECT sum(r.quantity) FROM job_receipts r WHERE r.wo_no = w.wo_no), 0)
                   ::float8 AS "bookedToStockQty",
                 ${sql.literal(boardState("today.d"))} AS "boardState",
                 CASE WHEN b.on_order > 0 THEN b.due_on::text END AS "boardDueOn",
                 CASE WHEN b.on_order > 0 AND ${sql.literal(BOARD_LAST_DUE_ON)} > l.due_on
                   THEN ${sql.literal(BOARD_LAST_DUE_ON)}::text END AS "boardAfterLineDue",
                 ${sql.literal(LATE_FINISH_JSON)} AS "lateFinish",
                 -- Where the job finishes: its last step on our machines.
                 (SELECT json_build_object('code', o.machine_code,
                                           'name', coalesce(nullif(m.description, ''), m.code))
                  FROM job_operations o JOIN machines m ON m.code = o.machine_code
                  WHERE o.wo_no = w.wo_no AND ${sql.literal(IN_HOUSE)}
                  ORDER BY o.seq DESC LIMIT 1) AS "lastMachine",
                 ${sql.literal(ORDER_SHIPPED)} AS "orderShipped"
          FROM (SELECT ${asOf}::date AS d) today, ${sql.literal(BOARD_JOBS_FROM)}
          CROSS JOIN LATERAL (SELECT ${sql.literal(NEXT_PLACE)} AS code) nx
          LEFT JOIN works_orders k ON k.wo_no = coalesce(w.kit_wo_no, w.split_from_wo_no)
          JOIN sales_order_lines l ON l.id = coalesce(w.sales_order_line_id, k.sales_order_line_id)
          WHERE l.order_no = ${orderNo}
          ORDER BY l.line_no, w.kit_wo_no NULLS FIRST, w.split_from_wo_no NULLS FIRST, w.wo_no
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
        if (jobs.length === 0) return [];
        const due = jobs.map((job) => job.dueOn).sort();
        const view = yield* calendar.view(
          [...new Set(jobs.flatMap((job) => job.lastMachine?.code ?? []))],
          due[0]!,
          due[due.length - 1]!,
        );
        return jobs.map(
          ({ lastMachine, ...job }) =>
            new OrderLineJob({ ...job, ...dueOnClosedDay(view, lastMachine, job.dueOn) }),
        );
      });

      const sheet = Effect.fn("OrderLineJobs.sheet")(function* (orderNo: number, woNo: number) {
        const [row] = yield* sql`
          SELECT 1 AS found FROM works_orders w
          LEFT JOIN works_orders k ON k.wo_no = coalesce(w.kit_wo_no, w.split_from_wo_no)
          JOIN sales_order_lines l ON l.id = coalesce(w.sales_order_line_id, k.sales_order_line_id)
          WHERE w.wo_no = ${woNo} AND l.order_no = ${orderNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        return yield* sheets.get(woNo);
      });

      return { list, sheet };
    }),
  );
}
