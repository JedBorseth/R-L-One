import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { customerCodes, seedUserId } from "./catalogue.ts";

/** The rep the seed user is, so "My customers" has something in it. */
const SEED_REP = "R01";

/**
 * Links the seed user to a rep and stars a few of the made-up orders for them, so "Orders I'm
 * following" shows lines at several stages. Picked from what was loaded, by due date, so it
 * draws nothing from the seed's shared random stream.
 */
export const seedFollowing = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO staff_preferences (user_id, rep_code, updated_by)
    VALUES (${seedUserId}, ${SEED_REP}, ${seedUserId})
    ON CONFLICT (user_id) DO UPDATE SET rep_code = EXCLUDED.rep_code
  `;
  yield* sql`
    WITH lines AS (
      SELECT l.order_no, l.due_on,
             CASE WHEN l.status = 'complete' THEN 'shipped'
                  WHEN l.despatched_qty > 0 THEN 'part shipped'
                  ELSE coalesce(w.status, 'no job') END AS stage,
             (SELECT max(n.despatch_date) FROM despatch_lines dl
              JOIN despatch_notes n ON n.despatch_no = dl.despatch_no AND n.status = 'confirmed'
              WHERE dl.sales_order_line_id = l.id) AS shipped_on
      FROM sales_order_lines l
      JOIN sales_orders so ON so.order_no = l.order_no
      LEFT JOIN works_orders w ON w.sales_order_line_id = l.id AND w.status <> 'cancelled'
      WHERE so.customer_code IN ${sql.in(customerCodes)} AND l.status IN ('open', 'complete')
    ),
    ranked AS (
      SELECT order_no, stage,
             row_number() OVER (PARTITION BY stage
                                ORDER BY shipped_on DESC NULLS LAST, due_on, order_no) AS place
      FROM lines WHERE stage <> 'shipped' OR shipped_on >= current_date - 7
    )
    INSERT INTO record_watches (user_id, record_kind, record_key, watching)
    SELECT DISTINCT ${seedUserId}, 'salesOrder', order_no::text, true FROM ranked WHERE place <= 2
    ON CONFLICT DO NOTHING
  `;
}).pipe(Effect.orDie);
