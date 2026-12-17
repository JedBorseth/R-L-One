import { ORDER_STAGES, OrdersByStage, type OrdersByStageInput } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { LINE_STAGE_JOINS, UNSHIPPED_LINE_STAGE } from "./lineStageSql.ts";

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
            SELECT l.order_no, ${sql.literal(UNSHIPPED_LINE_STAGE)} AS stage
            FROM open_orders oo
            JOIN sales_order_lines l ON l.order_no = oo.order_no AND l.status = 'open'
            ${sql.literal(LINE_STAGE_JOINS)}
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
