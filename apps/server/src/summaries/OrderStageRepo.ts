import { ORDER_STAGES, OrdersByStage, type OrdersByStageInput } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ORDER_STAGE } from "./orderStageSql.ts";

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
          placed AS MATERIALIZED (
            SELECT ${sql.literal(ORDER_STAGE("so.order_no"))} AS stage
            FROM sales_orders so WHERE so.status = 'open' AND ${ofCustomer}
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
