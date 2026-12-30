/**
 * Whether customer return `r` still waits for accounts: it counts, no live credit note is on it,
 * and nobody has said it needs none. The one definition behind the "Returns to credit" queue, the
 * returns list's Not credited filter, the delivery problem it leaves open and the invoices' warning.
 */
export const RETURN_TO_CREDIT = (r: string) => `(
  ${r}.cancelled_at IS NULL AND ${r}.no_credit_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM invoices rcn
                  WHERE rcn.id = ${r}.credit_note_id AND rcn.status <> 'void'))`;

/**
 * `InvoiceSummary.returnsToCredit` of invoice `i`: returns of the goods it bills, and, when this
 * invoice bills an order line a return reopened ("Ship them again"), that earlier return, whose
 * customer pays for the goods twice until it is credited.
 */
export const INVOICE_RETURNS_JSON = `
  CASE WHEN i.type = 'invoice' AND i.status <> 'void' AND i.despatch_no IS NOT NULL THEN (
    SELECT coalesce(json_agg(json_build_object(
             'returnNo', wr.id, 'despatchNo', wr.despatch_no,
             'billedAgain', wr.despatch_no <> i.despatch_no) ORDER BY wr.id), '[]'::json)
    FROM customer_returns wr
    WHERE ${RETURN_TO_CREDIT("wr")}
      AND (wr.despatch_no = i.despatch_no
           OR (wr.reopen_lines AND wr.customer_code = i.customer_code
               AND EXISTS (SELECT 1 FROM despatch_notes wd
                           WHERE wd.despatch_no = i.despatch_no AND wd.created_at > wr.created_at)
               AND EXISTS (SELECT 1 FROM invoices wi
                           WHERE wi.despatch_no = wr.despatch_no AND wi.status <> 'void')
               AND EXISTS (SELECT 1 FROM customer_return_lines wl
                           JOIN invoice_lines il2 ON il2.sales_order_line_id = wl.sales_order_line_id
                           WHERE wl.return_id = wr.id AND il2.invoice_id = i.id
                             AND NOT il2.is_charge)))
  ) ELSE '[]'::json END`;
