/*
 * What is still to bring the rest of a part shipped order line (docs/departures.md, "Closing a
 * line short, and a missing PO, while shipping"). One rule for the shipping dialogs, which say it,
 * and the customer's status page, which promises no day for a rest nothing is behind.
 */

/** The job still open that makes order line `l`, or one split off it; null when none is. */
export const REST_JOB = (l: string) => `(
  SELECT min(rest.wo_no) FROM (
    SELECT oj.wo_no, oj.status FROM works_orders oj WHERE oj.sales_order_line_id = ${l}.id
    UNION ALL
    SELECT sj.wo_no, sj.status FROM works_orders oj
    JOIN works_orders sj ON sj.split_from_wo_no = oj.wo_no
    WHERE oj.sales_order_line_id = ${l}.id) rest
  WHERE rest.status IN ('open', 'in_progress'))`;

/** The back-to-back PO still to bring more of order line `l`; null when none is. */
export const REST_PO = (l: string) => `(
  SELECT min(rl.po_no) FROM purchase_order_lines rl
  JOIN purchase_orders rp ON rp.po_no = rl.po_no
  WHERE rl.sales_order_line_id = ${l}.id AND rp.type = 'back_to_back'
    AND rl.status IN ('open', 'part_received'))`;

/** Order lines `l`, each with its order `so`, part `p` and item `s` at version `v`. */
export const LINE_FROM = `
  sales_order_lines l
  JOIN sales_orders so ON so.order_no = l.order_no
  JOIN parts p ON p.id = l.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN specs s ON s.id = v.spec_id`;
