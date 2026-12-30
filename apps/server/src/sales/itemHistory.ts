import { ITEM_PROBLEMS_SHOWN, type ItemHistory, ItemProblem, LastJobNote } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { redoReason } from "../production/ProductionReportRepo.ts";
import { REDO_JOBS } from "../production/redoSql.ts";

const ProblemRow = Schema.Struct({
  ...ItemProblem.fields,
  source: Schema.String,
  total: Schema.Int,
});
const decodeProblems = Schema.decodeUnknownEffect(Schema.Array(ProblemRow));
const decodeNotes = Schema.decodeUnknownEffect(Schema.Array(LastJobNote));

/**
 * What went wrong with an item before, for `customerCode`: complaints about an order or BOL
 * with it (when a return is linked to the complaint, one that has the item), goods sent back
 * for being bad, and jobs that made it again. A return in a complaint is told by the complaint.
 */
export const itemHistoryOf = Effect.fn("itemHistoryOf")(function* (
  sql: SqlClient.SqlClient,
  specNo: string,
  customerCode: string,
) {
  const lines = sql`
    lines AS (
      SELECT l.id, l.order_no, l.part_id
      FROM specs s
      JOIN spec_versions v ON v.spec_id = s.id
      JOIN parts p ON p.spec_version_id = v.id
      JOIN sales_order_lines l ON l.part_id = p.id
      JOIN sales_orders so ON so.order_no = l.order_no
      WHERE s.item_no = ${specNo} AND so.customer_code = ${customerCode}
    )`;
  const rows = yield* sql`
    WITH ${lines},
    returned AS (
      SELECT DISTINCT r.id, r.returned_on, r.reason
      FROM lines
      JOIN customer_return_lines rl ON rl.sales_order_line_id = lines.id
      JOIN customer_returns r ON r.id = rl.return_id
      WHERE r.cancelled_at IS NULL
    ),
    complained AS (
      SELECT k.id, k.raised_on, rc.description AS reason
      FROM complaints k
      JOIN reference_codes rc ON rc.kind = 'complaint_reason' AND rc.code = k.reason_code
      WHERE k.customer_code = ${customerCode}
        AND CASE
          WHEN EXISTS (SELECT 1 FROM complaint_links cl
                       WHERE cl.complaint_id = k.id AND cl.return_no IS NOT NULL)
          THEN EXISTS (SELECT 1 FROM complaint_links cl JOIN returned ON returned.id = cl.return_no
                       WHERE cl.complaint_id = k.id)
          WHEN k.order_no IS NOT NULL
          THEN k.order_no IN (SELECT order_no FROM lines)
          ELSE EXISTS (SELECT 1 FROM despatch_lines dl JOIN lines ON lines.id = dl.sales_order_line_id
                       WHERE dl.despatch_no = k.despatch_no)
        END
    ),
    problems AS (
      SELECT 'complaint' AS kind, id AS no, raised_on AS day, reason, '' AS source FROM complained
      UNION ALL
      SELECT 'return', id, returned_on, reason, 'return' FROM returned
      WHERE reason IN ('damaged', 'wrong_item', 'quality')
        AND NOT EXISTS (SELECT 1 FROM complaint_links cl WHERE cl.return_no = returned.id)
      UNION ALL
      SELECT 'redo', redo.wo_no, w.created_at::date, redo.reason, redo.source
      FROM ${sql.literal(REDO_JOBS)} redo
      JOIN works_orders w ON w.wo_no = redo.wo_no
      WHERE redo.customer_code = ${customerCode} AND w.status <> 'cancelled'
        AND w.part_id IN (SELECT part_id FROM lines)
    )
    SELECT kind, no, day::text AS on, reason, source, (count(*) OVER ())::int AS total
    FROM problems ORDER BY day DESC, no DESC LIMIT ${ITEM_PROBLEMS_SHOWN}
  `.pipe(Effect.flatMap(decodeProblems), Effect.orDie);
  const [lastJobNote] = yield* sql`
    WITH ${lines}
    SELECT w.wo_no AS "woNo", w.job_notes AS note
    FROM lines JOIN works_orders w ON w.sales_order_line_id = lines.id
    WHERE w.status <> 'cancelled' AND trim(w.job_notes) <> ''
    ORDER BY w.created_at DESC, w.wo_no DESC LIMIT 1
  `.pipe(Effect.flatMap(decodeNotes), Effect.orDie);
  return {
    problemCount: rows[0]?.total ?? 0,
    problems: rows.map(({ kind, no, on, reason, source }) => ({
      kind,
      no,
      on,
      reason: redoReason({ source, reason }),
    })),
    lastJobNote: lastJobNote ?? null,
  } satisfies ItemHistory;
});
