import { IS_LOT_UNIT, KEPT_QTY, LINE_VALUE, VALUE_TO_SHIP } from "./LineValue.ts";

/**
 * Order lines billed ahead of despatch: a manual invoice line picked from an open order
 * (`invoice_lines.bills_ahead`) counts as invoiced on its order line, and the despatch that
 * later ships the goods bills only the rest (docs/departures.md, "Manual invoices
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

/** Whether order line `l` was invoiced, by a despatch or ahead of one, and the goods kept. */
export const LOT_BILLED = `EXISTS (
  SELECT 1 FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
  WHERE il.sales_order_line_id = l.id AND (i.type = 'invoice' OR il.bills_ahead)
    AND i.status <> 'void' AND il.goods_value > 0 AND ${KEPT_QTY("il")} > 0)`;
/** What is left to invoice on order line `l`: a lot price is billed whole, then nothing. */
export const VALUE_LEFT_TO_INVOICE = `
  (CASE WHEN NOT ${IS_LOT_UNIT("l.price_unit_code")} THEN ${VALUE_TO_SHIP(LEFT_TO_INVOICE("l"))}
        WHEN ${LEFT_TO_INVOICE("l")} <= 0 OR ${LOT_BILLED} THEN 0
        ELSE ${LINE_VALUE("l")} END)`;
