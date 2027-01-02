import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";
import {
  HAS_SECOND_COMPONENT,
  PARTITION_WITHOUT_PIECES,
  PIECES_PER_BOX,
  SECOND_COMPONENT_SHEETS,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
} from "./pieces.ts";
import {
  BOARD_KINDS,
  DECIDED_REST_SHEETS,
  DECIDED_STOCK_AT,
  DECIDED_STOCK_SHEETS,
  JOB_BOARD_PART,
  RACK_TRIM,
} from "./rows.ts";

/**
 * Which open job each free stock sheet is promised to. A board decision puts no sheets aside: they
 * stay free stock until issued, so they are only free to a job once the jobs promised them earlier
 * have theirs (docs/departures.md, "Stock sheets are promised to one job at a time"). Everything
 * that counts promises counts them from here.
 */

const isSecondSheet = (alias: string) => `(${HAS_SECOND_COMPONENT}
    AND ${alias}.deckle_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_DECKLE}
    AND ${alias}.chop_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_CHOP})`;

/** Held for the jobs `jobs` selects, and on order for them. */
export const coveredFor = (jobs: string) => `(
    coalesce((SELECT sum(hp.quantity) FROM pallets hp
              WHERE hp.part_id = p.id AND hp.quantity > 0 AND hp.not_as_ordered IS NULL
                AND hp.works_order_no IN (${jobs})), 0)
    + coalesce((SELECT sum(greatest(hl.quantity - hl.received_qty, 0)) FROM purchase_order_lines hl
                WHERE hl.part_id = p.id AND hl.status IN ('open', 'part_received')
                  AND hl.works_order_no IN (${jobs})), 0))`;

/** See `BOARD_NEEDS`. */
const PROMISED_AT = `(CASE WHEN v.stock_board_part_id IS NULL
    THEN coalesce(${DECIDED_STOCK_AT}, w.created_at) ELSE w.created_at END)`;

/**
 * Those a board decision ever put on `p`, and those whose stock sheet is `p` or of its grade.
 * `BOARD_NEEDS` runs per part, so it looks at these alone.
 */
const JOBS_MAYBE_ON = `
      SELECT mbd.wo_no FROM board_decisions mbd WHERE mbd.stock_part_id = p.id
      UNION ALL
      SELECT mw.wo_no FROM parts msb
      JOIN spec_versions mv ON mv.stock_board_part_id = msb.id
      JOIN parts mfp ON mfp.spec_version_id = mv.id
      JOIN works_orders mw ON mw.part_id = mfp.id AND mw.status IN ('open', 'in_progress')
      WHERE msb.id = p.id OR msb.material_id = p.material_id
      UNION ALL
      -- Started before the item was changed, so still made to the board it had.
      SELECT kw.wo_no FROM works_orders kw
      JOIN parts ksb ON ksb.id = (kw.kept_design ->> 'stock_board_part_id')::integer
      WHERE kw.kept_design IS NOT NULL AND kw.status IN ('open', 'in_progress')
        AND (ksb.id = p.id OR ksb.material_id = p.material_id)`;

/**
 * What each open job still needs of board part `p` (`need`), and the sheets held or on order for it
 * (`covered`). A job on a stock sheet needs it for its first component; its second, if any, needs
 * the part of that grade at its own sheet size. Board issued counts for the first component before
 * the second; a job on rack trim, or marked complete for material, needs no more.
 *
 * `promised_at`: when the decision chose the sheets, or the job was raised. It never moves with a
 * due date, so a job keeps its place in the queue.
 */
export const BOARD_NEEDS = `
  SELECT w.wo_no, ${PROMISED_AT} AS promised_at,
         CASE
           WHEN c.first AND c.second
             THEN greatest(n.first + n.second - i.first - i.second - i.other, 0)
           WHEN c.first THEN greatest(n.first - i.first - i.other, 0)
           ELSE greatest(n.second - i.second
                         - greatest(i.other - greatest(n.first - i.first, 0), 0), 0)
         END AS need,
         ${coveredFor("w.wo_no")} AS covered
  FROM works_orders w
  JOIN parts fp ON fp.id = w.part_id
  JOIN LATERAL job_design(fp.spec_version_id, w.kept_design) v ON true
  LEFT JOIN parts sbp ON sbp.id = v.stock_board_part_id
  CROSS JOIN LATERAL (
    SELECT CASE WHEN v.stock_board_part_id IS NOT NULL THEN v.stock_board_part_id = p.id
                ELSE coalesce(${JOB_BOARD_PART} = p.id, false) END AS first,
           coalesce(sbp.material_id = p.material_id AND ${isSecondSheet("p")}, false) AS second
  ) c
  CROSS JOIN LATERAL (
    SELECT coalesce(${DECIDED_STOCK_SHEETS},
                    CASE WHEN ${PARTITION_WITHOUT_PIECES} THEN 0
                         ELSE ceil(w.quantity * ${PIECES_PER_BOX}
                                   / (v.number_out_deckle * v.number_out_chop)) END) AS first,
           ${SECOND_COMPONENT_SHEETS} AS second
  ) n
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(mi.quantity) FILTER (WHERE mi.part_id = ${JOB_BOARD_PART}), 0) AS first,
           coalesce(sum(mi.quantity) FILTER (WHERE mi.part_id <> ${JOB_BOARD_PART}
                                               AND ${isSecondSheet("ip")}), 0) AS second,
           -- Its own board, bought for what the decided stock sheets leave, takes none of them.
           greatest(coalesce(sum(mi.quantity) FILTER (WHERE mi.part_id <> ${JOB_BOARD_PART}
                                               AND NOT ${isSecondSheet("ip")}), 0)
                    - ${DECIDED_REST_SHEETS}, 0) AS other
    FROM material_issues mi JOIN parts ip ON ip.id = mi.part_id
    WHERE mi.wo_no = w.wo_no AND ip.kind IN ${BOARD_KINDS}
  ) i
  WHERE w.wo_no = ANY (ARRAY(${JOBS_MAYBE_ON})) AND (c.first OR c.second)
    AND w.status IN ('open', 'in_progress')
    AND w.board_issue_completed_at IS NULL AND NOT ${RACK_TRIM}`;

/** Their item's, or those a board decision chose. */
const FIRST_STOCK_PARTS = `(
        SELECT ov.stock_board_part_id FROM works_orders ow
        JOIN parts op ON op.id = ow.part_id
        JOIN LATERAL job_design(op.spec_version_id, ow.kept_design) ov ON true
        WHERE ow.status IN ('open', 'in_progress') AND ov.stock_board_part_id IS NOT NULL
        UNION
        SELECT od.stock_part_id FROM works_orders ow
        JOIN board_decisions od ON od.wo_no = ow.wo_no
        WHERE ow.status IN ('open', 'in_progress') AND od.stock_part_id IS NOT NULL)`;

/** Every part `BOARD_NEEDS` can find a need of. */
export const JOB_STOCK_PARTS = `(
    SELECT fs.id FROM parts fs WHERE fs.id IN ${FIRST_STOCK_PARTS}
    UNION
    SELECT ss.id FROM works_orders w
    JOIN parts fp ON fp.id = w.part_id
    JOIN LATERAL job_design(fp.spec_version_id, w.kept_design) v ON true
    JOIN parts sbp ON sbp.id = v.stock_board_part_id
    JOIN parts ss ON ss.kind = 'board' AND ss.material_id = sbp.material_id
      AND ${isSecondSheet("ss")}
    WHERE w.status IN ('open', 'in_progress'))`;

/**
 * Free sheets of `part`, open job `w`'s stock sheet, promised to jobs ahead of it; 0 when it needs
 * no more. The subquery reads nothing of the query around it, so Postgres works every job's figure
 * out once for the statement, not once per row.
 */
export const PROMISED_AHEAD = (part: string) => `coalesce(((
    SELECT jsonb_object_agg(q.key, q.ahead) FROM (
      SELECT p.id || '/' || n.wo_no AS key,
             sum(greatest(n.need - n.covered, 0)) OVER (
               PARTITION BY p.id ORDER BY n.promised_at, n.wo_no
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS ahead
      FROM parts p CROSS JOIN LATERAL (${BOARD_NEEDS}) n
      WHERE p.id IN ${FIRST_STOCK_PARTS}) q
    ) ->> (${part} || '/' || w.wo_no))::float8, 0)`;

/** With nothing held or on order for them. */
export interface StockPromise {
  readonly partId: number;
  readonly woNo: number;
  readonly sheets: number;
}
const readPromises = rowsOf({ partId: Schema.Int, woNo: Schema.Int, sheets: Schema.Number });

/** First promised first. */
export const stockPromises = Effect.fn("stockPromises")(function* (
  sql: SqlClient.SqlClient,
  partIds: ReadonlyArray<number>,
) {
  if (partIds.length === 0) return [];
  return yield* sql`
    SELECT p.id AS "partId", n.wo_no AS "woNo", (n.need - n.covered)::float8 AS sheets
    FROM parts p CROSS JOIN LATERAL (${sql.literal(BOARD_NEEDS)}) n
    WHERE p.id IN ${sql.in(partIds)} AND n.need > n.covered
    ORDER BY p.id, n.promised_at, n.wo_no
  `.pipe(readPromises);
});

/** Every job's, without `woNo`. */
export const promisedToOthers = (
  promises: ReadonlyArray<StockPromise>,
  partId: number,
  woNo?: number,
): number =>
  promises.reduce((sum, p) => (p.partId === partId && p.woNo !== woNo ? sum + p.sheets : sum), 0);
