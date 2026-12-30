/**
 * The quotes behind order `orderNo` (an SQL expression), as rows of `quoteNo` and `reference`:
 * the quote that raised the order, and the one each of its item versions was last quoted on.
 */
export const ORDER_QUOTES = (orderNo: string): string => `
  SELECT q.quote_no AS "quoteNo", q.reference
  FROM quotes q
  WHERE q.sales_order_no = ${orderNo}
     OR q.id IN (SELECT (SELECT i.id FROM quotes i
                         WHERE i.spec_id = v.spec_id AND i.item_version <= v.version_no
                         ORDER BY i.item_version DESC, i.quote_no DESC LIMIT 1)
                 FROM sales_order_lines l
                 JOIN parts p ON p.id = l.part_id
                 JOIN spec_versions v ON v.id = p.spec_version_id
                 WHERE l.order_no = ${orderNo} AND l.status <> 'cancelled')`;
