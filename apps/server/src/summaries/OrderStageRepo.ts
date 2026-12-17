import { ORDER_STAGES, OrdersByStage, type OrdersByStageInput } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { WHOLE_ITEM_PO } from "../production/outworkSql.ts";
import { JOB_BOARD_PART } from "../production/rows.ts";
import { BOARD_FIGURES, boardState } from "../queues/boardSql.ts";

/**
 * Job `w` can't start for want of board: none is here or issued to it, or it is cut from a
 * stock sheet there are none free of. (Any board still to come is missing, late or not, so
 * `boardState`'s "today" doesn't matter.)
 */
const BOARD_MISSING = `(CASE ${boardState("current_date")}
  WHEN 'to_order' THEN true WHEN 'ordered' THEN true WHEN 'late' THEN true
  WHEN 'from_stock' THEN NOT EXISTS (
    SELECT 1 FROM pallets fb
    WHERE fb.part_id = ${JOB_BOARD_PART} AND fb.quantity > 0 AND fb.works_order_no IS NULL)
  ELSE false END)`;

const decodeRow = Schema.decodeUnknownEffect(OrdersByStage);

/**
 * Open sales orders by stage (`OrdersByStage` in the domain says which is which), each order
 * once: the numbers add up to the order book's open orders.
 */
export class OrderStageRepo extends Context.Service<
  OrderStageRepo,
  { readonly get: (input: OrdersByStageInput) => Effect.Effect<OrdersByStage> }
>()("rl-one/summaries/OrderStageRepo") {
  static readonly layer = Layer.effect(
    OrderStageRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = Effect.fn("OrderStageRepo.get")(function* ({ customerCode }: OrdersByStageInput) {
        const ofCustomer =
          customerCode === undefined ? sql`true` : sql`so.customer_code = ${customerCode}`;
        const rows = yield* sql`
          WITH stages AS (
            SELECT stage, place FROM unnest(${sql.literal(`ARRAY['${ORDER_STAGES.join("', '")}']`)})
              WITH ORDINALITY AS s (stage, place)
          ),
          open_orders AS MATERIALIZED (
            SELECT so.order_no,
                   EXISTS (SELECT 1 FROM sales_order_lines l
                           WHERE l.order_no = so.order_no AND l.despatched_qty > 0) AS shipped
            FROM sales_orders so WHERE so.status = 'open' AND ${ofCustomer}
          ),
          line_stages AS (
            SELECT l.order_no,
                   CASE
                     WHEN stock.qty >= l.quantity THEN 'ready_to_ship'
                     WHEN job.wo_no IS NULL AND l.order_type IN ('sales_and_works', 'works_only')
                       THEN 'waiting_production'
                     WHEN job.wo_no IS NULL THEN 'waiting_materials'
                     -- Finished a little short, or the last of it isn't on a pallet yet.
                     WHEN job.status = 'complete' AND stock.qty > 0 THEN 'ready_to_ship'
                     WHEN work.started THEN 'in_production'
                     WHEN work.missing THEN 'waiting_materials'
                     ELSE 'waiting_production'
                   END AS stage
            FROM open_orders oo
            JOIN sales_order_lines l ON l.order_no = oo.order_no AND l.status = 'open'
            LEFT JOIN works_orders job
              ON job.sales_order_line_id = l.id AND job.status <> 'cancelled'
            CROSS JOIN LATERAL (
              SELECT coalesce(sum(pa.quantity), 0) AS qty FROM pallets pa
              WHERE pa.part_id = l.part_id AND pa.quantity > 0
                AND (pa.works_order_no IS NULL OR pa.works_order_no = job.wo_no)
            ) stock
            -- The line's job, and for a kit the jobs making its components.
            LEFT JOIN LATERAL (
              SELECT bool_or(w.status <> 'open') AS started,
                     bool_or(w.status = 'open'
                             AND (${sql.literal(BOARD_MISSING)}
                                  OR ${sql.literal(WHOLE_ITEM_PO)} IS NOT NULL)) AS missing
              FROM works_orders w
              JOIN parts p ON p.id = w.part_id
              LEFT JOIN spec_versions v ON v.id = p.spec_version_id
              ${sql.literal(BOARD_FIGURES)}
              WHERE (w.wo_no = job.wo_no OR w.kit_wo_no = job.wo_no) AND w.status <> 'cancelled'
            ) work ON job.wo_no IS NOT NULL
            WHERE NOT oo.shipped
          ),
          placed AS (
            -- An open order with no open line and nothing shipped has not started.
            SELECT CASE WHEN oo.shipped THEN 'part_shipped'
                        ELSE coalesce((SELECT ls.stage FROM line_stages ls
                                       JOIN stages s ON s.stage = ls.stage
                                       WHERE ls.order_no = oo.order_no
                                       ORDER BY s.place LIMIT 1), 'waiting_production')
                   END AS stage
            FROM open_orders oo
          )
          SELECT (SELECT count(*)::int FROM placed) AS total,
                 (SELECT json_agg(json_build_object('stage', s.stage, 'orders',
                           (SELECT count(*)::int FROM placed WHERE placed.stage = s.stage))
                         ORDER BY s.place)
                  FROM stages s) AS stages
        `.pipe(Effect.orDie);
        return yield* decodeRow(rows[0]).pipe(Effect.orDie);
      });

      return OrderStageRepo.of({ get });
    }),
  );
}
