import { unitCount, ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodeUse = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      partNo: Schema.String,
      unitCode: Schema.String,
      inStock: Schema.Boolean,
      onOrder: Schema.Boolean,
    }),
  ),
);

/**
 * Refuses to change the unit a part is counted in while it has stock or an open PO line: only
 * the name would change, so 50 LB would become 50 of the new unit.
 */
export const checkUnitChange = Effect.fn("checkUnitChange")(function* (
  sql: SqlClient.SqlClient,
  partId: number,
  unitCode: string,
) {
  const [part] = yield* sql`
    SELECT p.part_no AS "partNo", p.unit_code AS "unitCode",
           EXISTS (SELECT 1 FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0)
             AS "inStock",
           EXISTS (SELECT 1 FROM purchase_order_lines l
                   WHERE l.part_id = p.id AND l.status IN ('open', 'part_received')) AS "onOrder"
    FROM parts p WHERE p.id = ${partId}
  `.pipe(Effect.flatMap(decodeUse), Effect.orDie);
  if (!part || part.unitCode === unitCode || !(part.inStock || part.onOrder)) return;
  return yield* new ValidationFailed({
    message: `${part.partNo} is counted in ${unitCount(part.unitCode)} and ${
      part.inStock ? "has stock" : "is on order"
    }: take it to 0 first, or add a new one in ${unitCount(unitCode)}`,
  });
});
