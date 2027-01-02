import type * as SqlClient from "effect/sql/SqlClient";

/**
 * With no order line's cost price, a job for stock values what it makes at the spec's break at or
 * below its quantity, else its smallest. Not a kit's components (`KitJobs` costs them) nor a
 * sample's boxes.
 */
export const setStockCost = (sql: SqlClient.SqlClient, woNo: number) => sql`
  UPDATE works_orders w
  SET unit_cost = coalesce(
    (SELECT b.total_cost_per_1000 / 1000 FROM spec_qty_breaks b
     WHERE b.spec_version_id = p.spec_version_id AND b.total_cost_per_1000 IS NOT NULL
     ORDER BY b.quantity > w.quantity, abs(b.quantity - w.quantity) LIMIT 1),
    w.unit_cost)
  FROM parts p
  WHERE p.id = w.part_id AND w.wo_no = ${woNo}
    AND job_line_id(w.sales_order_line_id, w.split_from_wo_no) IS NULL
    AND w.kit_wo_no IS NULL AND w.spec_sample_id IS NULL
`;
