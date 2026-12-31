import { JOB_BOARD_JSON } from "../production/jobBoardSql.ts";
import { BOARD_KINDS, WORKS_ORDER_JOINS } from "../production/rows.ts";
import { ON_PLAN } from "../production/shippedOut.ts";
import { JOB_RUNS_ON } from "../queues/boardSql.ts";

/**
 * The day the job that board PO line `l` (its part `pt`) is for runs, while the board is still to
 * come and the job waits for it: the soonest, when its order line has several jobs. Null on every
 * other line, and for a job that has all the sheets it needs, as on the plan (`lateArrivals.ts`).
 * It reads a job's whole board, so it is for one order's lines and not for a list of them all.
 */
export const BOARD_LINE_RUNS_ON = `(CASE
  WHEN l.status IN ('open', 'part_received') AND pt.kind IN ${BOARD_KINDS}
       AND l.job_operation_id IS NULL
  THEN (
    SELECT min(job.runs_on) FROM (
      SELECT ${JOB_RUNS_ON} AS runs_on, ${JOB_BOARD_JSON} AS board
      FROM (SELECT l.works_order_no AS wo_no, l.sales_order_line_id AS line_id) buys
      JOIN works_orders w
        ON w.wo_no = buys.wo_no
           OR (buys.line_id IS NOT NULL AND w.sales_order_line_id = buys.line_id)
      ${WORKS_ORDER_JOINS}
      WHERE ${ON_PLAN}
    ) job
    WHERE NOT coalesce((job.board ->> 'inStock')::boolean, true)) END)`;
