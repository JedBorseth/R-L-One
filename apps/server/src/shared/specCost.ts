import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodeCosts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ cost: Schema.NullOr(Schema.Number) })),
);

/**
 * What one of an item costs at a quantity: its spec version's costing at the quantity break at
 * or below the quantity (`total_cost_per_1000` / 1000). Null when no break is that small, or
 * the break was never costed. Manual invoice lines and new finished pallets cost an item with
 * this; a sales order line has its own rule (`OrderPricing.cost`).
 *
 * `orSmallestBreak`: only costed breaks count, and a quantity below every costed break takes
 * the smallest costed break's cost instead of none (a pallet of found stock is rarely a whole
 * run).
 */
export const specCostEach = (
  sql: SqlClient.SqlClient,
  specVersionId: number,
  quantity: number,
  options: { readonly orSmallestBreak?: boolean } = {},
) =>
  sql`
    SELECT (total_cost_per_1000 / 1000)::float8 AS cost FROM spec_qty_breaks
    WHERE spec_version_id = ${specVersionId}
      ${
        options.orSmallestBreak
          ? sql`AND total_cost_per_1000 > 0`
          : sql`AND quantity <= ${quantity}::numeric`
      }
    ORDER BY (quantity <= ${quantity}::numeric) DESC, abs(quantity - ${quantity}::numeric)
    LIMIT 1
  `.pipe(
    Effect.flatMap(decodeCosts),
    Effect.map((rows) => rows[0]?.cost ?? null),
    Effect.orDie,
  );
