import {
  type ProductionPlanInput,
  ProductionPlanRow,
  ProductionPlanRpcs,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { type Followed, followFilters, forViewer } from "../shared/followFilters.ts";
import { offsetPage } from "../shared/Paging.ts";
import { JOB_BOARD_JSON, ROUTE_TEXT } from "./jobBoardSql.ts";
import { JOB_ORDER_NO, JOB_SAMPLE_JSON, WORKS_ORDER_FROM } from "./rows.ts";
import { NEXT_PLACE } from "./stepSql.ts";

/**
 * The Production Plan (OrderlineBOX PCKe026): jobs due in a range with their order line,
 * route and board. Filtering on the board is the material availability view.
 */

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(ProductionPlanRow));

/** Rows on one call; the plan is a working list, not a report over years. */
const MAX_ROWS = 500;

export class ProductionPlanRepo extends Context.Service<
  ProductionPlanRepo,
  {
    readonly plan: (
      input: ProductionPlanInput & Followed,
    ) => Effect.Effect<ReadonlyArray<ProductionPlanRow>, ValidationFailed>;
  }
>()("rl-one/production/ProductionPlanRepo") {
  static readonly layer = Layer.effect(
    ProductionPlanRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const plan = Effect.fn("ProductionPlanRepo.plan")(function* (
        input: ProductionPlanInput & Followed,
      ) {
        if (input.dueFrom !== undefined && input.dueFrom > input.dueTo) {
          return yield* new ValidationFailed({ message: "`dueTo` is before `dueFrom`" });
        }
        const where = [
          sql`w.due_on <= ${input.dueTo}::date`,
          input.includeComplete
            ? sql`w.status <> 'cancelled'`
            : sql`w.status IN ('open', 'in_progress')`,
          ...followFilters(sql, input, {
            customer: "c.code",
            order: JOB_ORDER_NO,
            job: "w.wo_no",
          }),
        ];
        if (input.dueFrom !== undefined) where.push(sql`w.due_on >= ${input.dueFrom}::date`);
        if (input.customerCode !== undefined) where.push(sql`c.code = ${input.customerCode}`);
        if (input.orderNo !== undefined) {
          // bigint: a number too long to be an order finds nothing instead of failing.
          where.push(sql`${sql.literal(JOB_ORDER_NO)} = ${input.orderNo}::bigint`);
        }
        if (input.currentMachineCode !== undefined) {
          where.push(sql`${sql.literal(NEXT_PLACE)} = ${input.currentMachineCode}`);
        }
        const board = input.board ?? "all";
        const boardWhere =
          board === "all"
            ? sql`true`
            : board === "in_stock"
              ? sql`(j.board IS NULL OR (j.board ->> 'inStock')::boolean)`
              : sql`(j.board IS NOT NULL AND NOT (j.board ->> 'inStock')::boolean)`;
        // A job's board is slow to work out. Filtering on it, choose the jobs by everything else
        // first (OFFSET 0 keeps Postgres from working it out for every job due, several times);
        // not filtering on it, only the jobs on the page need it.
        const filtersBoard = board !== "all";
        return yield* sql`
          SELECT j.* FROM (
            SELECT w.wo_no AS "woNo", w.status, l.order_no AS "orderNo", l.line_no AS "lineNo",
                   coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                   coalesce(v.customer_ref, '') AS "customerRef",
                   c.code AS "customerCode", c.name AS "customerName",
                   ${sql.literal(JOB_SAMPLE_JSON)} AS sample,
                   p.part_no AS "partNo", s.item_no AS "specNo", v.version_no AS "versionNo",
                   coalesce(nullif(l.description, ''), nullif(p.description, ''),
                            v.description, '') AS description,
                   coalesce(v.printed, false) AS printed,
                   coalesce(v.closure, 'none') AS closure,
                   w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
                   (SELECT min(o.planned_on)::text FROM job_operations o
                    WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL) AS "plannedOn",
                   ${sql.literal(ROUTE_TEXT)} AS route,
                   ${sql.literal(NEXT_PLACE)} AS "nextMachineCode",
                   ARRAY(SELECT o.machine_code::text FROM job_operations o
                         WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL
                           AND o.outside_process_code IS NULL
                           AND coalesce(o.run_speed, 0) <= 0
                           AND o.planned_qty > o.booked_qty + o.scrapped_qty
                         ORDER BY o.seq) AS "noSpeedMachines",
                   CASE WHEN v.pallet_qty > 0 THEN ceil(w.quantity / v.pallet_qty)::int END
                     AS pallets,
                   w.job_sheet_printed_at IS NOT NULL AS "jobSheetPrinted",
                   ${sql.literal(JOB_BOARD_JSON)} AS board
            FROM ${sql.literal(WORKS_ORDER_FROM)}
            WHERE ${sql.and(where)}
            ${sql.literal(filtersBoard ? "OFFSET 0" : "")}
          ) j
          WHERE ${boardWhere}
          ORDER BY j."dueOn", j."woNo"
          LIMIT ${Math.min(input.limit ?? MAX_ROWS, MAX_ROWS)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
      });

      return { plan };
    }),
  );
}

export const ProductionPlanHandlers = ProductionPlanRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ProductionPlanRepo;
    return {
      productionPlan: (input) => forViewer(input, repo.plan),
      pageProductionPlan: (input) => forViewer(input, (mine) => offsetPage(repo.plan, mine)),
    };
  }),
).pipe(Layer.provide(ProductionPlanRepo.layer));
