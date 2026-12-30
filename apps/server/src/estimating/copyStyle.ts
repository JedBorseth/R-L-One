import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** What a style is besides its number, flute and name. */
const COPIED =
  "flap_required, two_dimensional, manual_dimensions, non_corrugated, min_job_value, dims_mode, " +
  "blank_layout, flat_pct, print_scores, multi_depth, divisions, buffers, pads, slits, " +
  "reverse_slits, stack_factor_pct";
const ROUTE =
  "seq, machine_code, operation_code, cost_centre_code, setup_minutes, run_speed, operators, " +
  "outside_process_code, join_condition, print_colours, hand_holes, component_no, stock_board, " +
  "die_cut, case_maker";

/**
 * A copy of style row `from` under another number and flute: its settings, components and
 * standard route. Answers its id; null when that number and flute are taken. The flute must
 * exist. Joins the caller's transaction.
 */
export const copyStyle = Effect.fn("copyStyle")(function* (
  sql: SqlClient.SqlClient,
  from: number,
  to: { readonly styleNo: string; readonly fluteCode: string; readonly description?: string },
) {
  const copied = sql.literal(COPIED);
  const [row] = yield* sql<{ id: number }>`
    INSERT INTO styles (style_no, flute_code, description, live, ${copied})
    SELECT ${to.styleNo}, ${to.fluteCode},
           coalesce(${to.description ?? null}::text, description), true, ${copied}
    FROM styles WHERE id = ${from}
    ON CONFLICT (style_no, flute_code) DO NOTHING
    RETURNING id
  `;
  if (row === undefined) return null;
  yield* sql`
    INSERT INTO style_components (style_id, component_no, description, quantity)
    SELECT ${row.id}, component_no, description, quantity
    FROM style_components WHERE style_id = ${from}
  `;
  const route = sql.literal(ROUTE);
  yield* sql`
    INSERT INTO style_route_ops (style_id, ${route})
    SELECT ${row.id}, ${route} FROM style_route_ops WHERE style_id = ${from}
  `;
  return row.id;
}, Effect.orDie);
