import { withToolingPaid } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { decodeJsonRows } from "../shared/JsonRows.ts";

const decodeOrdered = decodeJsonRows(
  Schema.Struct({
    orderNo: Schema.Int,
    inputs: Schema.Json,
    results: Schema.Json,
    quantities: Schema.Array(Schema.Number),
  }),
);

/**
 * `inputs` for a new quote of an item already ordered, with the tooling its orders paid for
 * marked as already paid (`withToolingPaid`), and whether the die and plates were. The item is the
 * one a version of quote family `familyId` was made into, or item `specId`. An order counts from
 * when a quote became its item until it is cancelled, as repeat order counts them.
 */
export const paidToolingOf = Effect.fn("paidToolingOf")(function* <I>(
  sql: SqlClient.SqlClient,
  inputs: I,
  item: { readonly familyId: number | null; readonly specId: number | null },
) {
  const [found] = yield* sql`
    SELECT coalesce(json_agg(x ORDER BY x."orderNo"), '[]'::json) AS rows FROM (
      SELECT min(l.order_no) AS "orderNo", f.inputs, f.results,
             json_agg(l.quantity::float8) AS quantities
      FROM quotes f
      JOIN spec_versions v ON v.spec_id = f.spec_id
      JOIN parts p ON p.spec_version_id = v.id
      JOIN sales_order_lines l ON l.part_id = p.id AND l.status <> 'cancelled'
      WHERE (coalesce(f.family_id, f.id) = ${item.familyId} OR f.spec_id = ${item.specId})
        AND l.created_at >= coalesce(
          (SELECT min(e.created_at) FROM quote_events e
           WHERE e.quote_id = f.id AND e.action = 'converted'), '-infinity')
      GROUP BY f.id
    ) x
  `.pipe(Effect.orDie);
  const ordered = yield* decodeOrdered(found!.rows);
  const first = ordered[0];
  const none = { inputs, die: false, plates: false };
  if (first === undefined) return none;
  const paid = withToolingPaid(inputs, first.orderNo, ordered);
  return { inputs: paid.inputs, die: paid.kinds.has("die"), plates: paid.kinds.has("plates") };
});
