/**
 * Order lines billed ahead of despatch: a manual invoice line picked from an open order
 * (`invoice_lines.bills_ahead`) counts as invoiced on its order line, and the despatch that
 * later ships the goods bills only the rest (docs/orderline-departures.md, "Manual invoices
 * from an open order").
 *
 * Every change to the balance locks the order line row (`FOR UPDATE`) first, so two of them
 * can't both use the same quantity, and keeps it at zero or more: a despatch uses at most what
 * is left, a credit note gives back at most what is left, and a void that would take it below
 * zero is refused.
 */

/**
 * What order line `l` (an id expression) has billed ahead and not yet shipped: the quantity on
 * billed-ahead lines of manual invoices not void, less what credit notes not void gave back,
 * less what despatches not cancelled shipped against it.
 */
export const BILLED_AHEAD_LEFT = (l: string) => `(
  coalesce((SELECT sum(ba.quantity) FROM invoice_lines ba
            JOIN invoices bi ON bi.id = ba.invoice_id
            WHERE ba.sales_order_line_id = ${l} AND ba.bills_ahead AND bi.status <> 'void'), 0)
  - coalesce((SELECT sum(br.prebill_released_qty) FROM invoice_lines br
              JOIN invoices bc ON bc.id = br.invoice_id
              WHERE br.sales_order_line_id = ${l} AND br.prebill_released_qty > 0
                AND bc.status <> 'void'), 0)
  - coalesce((SELECT sum(bd.prebilled_qty) FROM despatch_lines bd
              JOIN despatch_notes bn ON bn.despatch_no = bd.despatch_no
              WHERE bd.sales_order_line_id = ${l} AND bd.prebilled_qty > 0
                AND bn.status <> 'cancelled'), 0))`;

/**
 * What order line `l` (a `sales_order_lines` alias) still has to invoice: an open line's
 * quantity less what has shipped (each despatch billed it, or used billed-ahead quantity) and
 * less what is billed ahead. Nothing on a line that is not open or is made without invoicing.
 */
export const LEFT_TO_INVOICE = (l = "l") => `
  (CASE WHEN ${l}.status <> 'open' OR ${l}.order_type = 'works_only' THEN 0
        ELSE greatest(${l}.quantity - ${l}.despatched_qty - ${BILLED_AHEAD_LEFT(`${l}.id`)}, 0)
   END)`;
