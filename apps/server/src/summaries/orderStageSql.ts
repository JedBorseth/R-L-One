import { ORDER_STAGES } from "@rl-one/domain";
import { LINE_STAGE_JOINS, UNSHIPPED_LINE_STAGE } from "./lineStageSql.ts";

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
      SELECT ${UNSHIPPED_LINE_STAGE} AS stage
      FROM sales_order_lines l
      ${LINE_STAGE_JOINS}
      WHERE l.order_no = ${orderNo} AND l.status = 'open'
    ) ls
    ORDER BY array_position(${STAGE_ORDER}, ls.stage) LIMIT 1
  ), 'waiting_production') END)`;
