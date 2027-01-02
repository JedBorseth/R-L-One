import { ORDER_STAGES, OrdersByStage, type OrdersByStageInput } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { rowAs } from "../shared/rows.ts";
import { ORDER_STAGE } from "./orderStageSql.ts";

const readRow = rowAs(OrdersByStage);

/**
 * Open sales orders by stage (`OrdersByStage` in the domain says which is which), each order
 * once: the numbers add up to the order book's open orders.
 */
export class OrderStageRepo extends Context.Service<OrderStageRepo>()(
  "rl-one/summaries/OrderStageRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = Effect.fn("OrderStageRepo.get")(function* ({ customerCode }: OrdersByStageInput) {
        const ofCustomer =
          customerCode === undefined ? sql`true` : sql`so.customer_code = ${customerCode}`;
        return yield* sql`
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
        `.pipe(readRow);
      });

      return { get };
    }),
  },
) {
  static readonly layer = Layer.effect(OrderStageRepo, OrderStageRepo.make);
}
