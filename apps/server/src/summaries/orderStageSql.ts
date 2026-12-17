import { ORDER_STAGES } from "@rl-one/domain";
import { WHOLE_ITEM_PO } from "../production/outworkSql.ts";
import { JOB_BOARD_PART } from "../production/rows.ts";
import { BOARD_FIGURES, boardState } from "../queues/boardSql.ts";

/**
 * Job `w` can't start for want of board: none is here or issued to it, or it is cut from a
 * stock sheet there are none free of. (Any board still to come is missing, late or not, so
 * `boardState`'s "today" doesn't matter.)
 */
const BOARD_MISSING = `(CASE ${boardState("current_date")}
  WHEN 'to_order' THEN true WHEN 'ordered' THEN true WHEN 'late' THEN true
  WHEN 'from_stock' THEN NOT EXISTS (
    SELECT 1 FROM pallets fb
    WHERE fb.part_id = ${JOB_BOARD_PART} AND fb.quantity > 0 AND fb.works_order_no IS NULL)
  ELSE false END)`;

/** The stages first to last, for `array_position`. */
const STAGE_ORDER = `ARRAY['${ORDER_STAGES.join("', '")}']::text[]`;

/**
 * The production stage (`OrderStage`) of the open sales order numbered `orderNo` (an SQL
 * expression), as `OrdersByStage` in the domain describes: `part_shipped` once anything has
 * shipped, else the stage of its furthest-behind open line. An open order with no open line
 * and nothing shipped has not started. Meant for open orders only.
 */
export const ORDER_STAGE = (orderNo: string) => `(
  CASE WHEN EXISTS (SELECT 1 FROM sales_order_lines sl
                    WHERE sl.order_no = ${orderNo} AND sl.despatched_qty > 0)
    THEN 'part_shipped'
  ELSE coalesce((
    SELECT ls.stage FROM (
      SELECT CASE
               WHEN stock.qty >= l.quantity THEN 'ready_to_ship'
               WHEN job.wo_no IS NULL AND l.order_type IN ('sales_and_works', 'works_only')
                 THEN 'waiting_production'
               WHEN job.wo_no IS NULL THEN 'waiting_materials'
               -- Finished a little short, or the last of it isn't on a pallet yet.
               WHEN job.status = 'complete' AND stock.qty > 0 THEN 'ready_to_ship'
               WHEN work.started THEN 'in_production'
               WHEN work.missing THEN 'waiting_materials'
               ELSE 'waiting_production'
             END AS stage
      FROM sales_order_lines l
      LEFT JOIN works_orders job
        ON job.sales_order_line_id = l.id AND job.status <> 'cancelled'
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(pa.quantity), 0) AS qty FROM pallets pa
        WHERE pa.part_id = l.part_id AND pa.quantity > 0
          AND (pa.works_order_no IS NULL OR pa.works_order_no = job.wo_no)
      ) stock
      -- The line's job, and for a kit the jobs making its components.
      LEFT JOIN LATERAL (
        SELECT bool_or(w.status <> 'open') AS started,
               bool_or(w.status = 'open'
                       AND (${BOARD_MISSING} OR ${WHOLE_ITEM_PO} IS NOT NULL)) AS missing
        FROM works_orders w
        JOIN parts p ON p.id = w.part_id
        LEFT JOIN spec_versions v ON v.id = p.spec_version_id
        ${BOARD_FIGURES}
        WHERE (w.wo_no = job.wo_no OR w.kit_wo_no = job.wo_no) AND w.status <> 'cancelled'
      ) work ON job.wo_no IS NOT NULL
      WHERE l.order_no = ${orderNo} AND l.status = 'open'
    ) ls
    ORDER BY array_position(${STAGE_ORDER}, ls.stage) LIMIT 1
  ), 'waiting_production') END)`;
