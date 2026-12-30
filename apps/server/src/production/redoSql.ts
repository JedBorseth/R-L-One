/**
 * The jobs that make again what went wrong, one row each: `wo_no`, `source`, `source_no`,
 * `reason` (a return's own code, or a complaint's in words), `customer_code`, and the order and
 * job it makes again, when known. A job is a redo when it was raised from a return for goods
 * scrapped, or a complaint links it, or the order it is for, as the redo. A job split off one is
 * one too. A return says the most, so it comes first for a job that is both.
 */
export const REDO_JOBS = `(
  SELECT DISTINCT ON (f.wo_no) f.*
  FROM (
    SELECT w.wo_no, 'return' AS source, r.id AS source_no, r.reason, r.customer_code,
           sol.order_no AS original_order_no, w.split_from_wo_no AS original_wo_no
    FROM works_orders w
    JOIN customer_return_lines l ON l.id = w.customer_return_line_id
    JOIN customer_returns r ON r.id = l.return_id
    JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
    UNION ALL
    SELECT w.wo_no, 'complaint', k.id, rc.description, k.customer_code, k.order_no, NULL
    FROM (
      SELECT cl.complaint_id, cl.wo_no FROM complaint_links cl WHERE cl.wo_no IS NOT NULL
      UNION ALL
      SELECT cl.complaint_id, ow.wo_no
      FROM complaint_links cl
      JOIN sales_order_lines ol ON ol.order_no = cl.order_no
      JOIN works_orders ow ON ow.sales_order_line_id = ol.id
    ) linked
    JOIN works_orders w ON w.wo_no = linked.wo_no OR w.split_from_wo_no = linked.wo_no
    JOIN complaints k ON k.id = linked.complaint_id
    JOIN reference_codes rc ON rc.kind = 'complaint_reason' AND rc.code = k.reason_code
  ) f
  ORDER BY f.wo_no, f.source DESC, f.source_no
)`;
