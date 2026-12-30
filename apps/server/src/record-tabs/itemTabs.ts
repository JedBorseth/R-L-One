import { canCall, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * How many order lines, jobs and samples an item has, all versions, as its page's tabs list them
 * (`pageOrderLines`, `listWorksOrders`, `listSpecSamples`); null for a list `user` may not see,
 * and 0 for an item that isn't there.
 */
export const itemTabCounts = Effect.fn("itemTabCounts")(function* (
  sql: SqlClient.SqlClient,
  itemNo: string,
  user: StaffUser,
) {
  const [counts] = yield* sql<{ orderLines: number; jobs: number; samples: number }>`
    WITH item AS (SELECT id FROM specs WHERE item_no = upper(btrim(${itemNo}))),
         made AS (SELECT p.id FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
                  JOIN item ON item.id = v.spec_id)
    SELECT (SELECT count(*)::int FROM sales_order_lines l JOIN made ON made.id = l.part_id)
             AS "orderLines",
           (SELECT count(*)::int FROM works_orders w JOIN made ON made.id = w.part_id) AS jobs,
           (SELECT count(*)::int FROM spec_samples sa JOIN item ON item.id = sa.spec_id) AS samples
  `.pipe(Effect.orDie);
  return {
    orderLines: canCall(user.permissions, "pageOrderLines") ? counts!.orderLines : null,
    jobs: canCall(user.permissions, "listWorksOrders") ? counts!.jobs : null,
    samples: canCall(user.permissions, "listSpecSamples") ? counts!.samples : null,
  };
});
