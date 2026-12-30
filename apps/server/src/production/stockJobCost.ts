import type * as SqlClient from "effect/sql/SqlClient";

/**
 * With no order line to take a cost price from, a job for stock values what it makes at the
 * spec's cost for the job's quantity: its break at or below it, else its smallest break. A
 * kit's component jobs are costed by the kit (`KitJobs`), and a sample's boxes are not
 * valued.
 */
export const setStockCost = (sql: SqlClient.SqlClient, woNo: number) => sql`
  UPDATE works_orders w
  SET unit_cost = coalesce(
    (SELECT b.total_cost_per_1000 / 1000 FROM spec_qty_breaks b
     WHERE b.spec_version_id = p.spec_version_id AND b.total_cost_per_1000 IS NOT NULL
       AND b.quantity <= w.quantity
     ORDER BY b.quantity DESC LIMIT 1),
    (SELECT b.total_cost_per_1000 / 1000 FROM spec_qty_breaks b
     WHERE b.spec_version_id = p.spec_version_id AND b.total_cost_per_1000 IS NOT NULL
     ORDER BY b.quantity LIMIT 1),
    w.unit_cost)
  FROM parts p
  WHERE p.id = w.part_id AND w.wo_no = ${woNo}
    AND job_line_id(w.sales_order_line_id, w.split_from_wo_no) IS NULL
    AND w.kit_wo_no IS NULL AND w.spec_sample_id IS NULL
`;
