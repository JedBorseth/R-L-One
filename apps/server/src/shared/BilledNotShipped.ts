import { BILLED_AHEAD_LEFT } from "./BilledAhead.ts";
import { DEPOSIT_LEFT } from "./DepositValue.ts";
import { IS_LOT_UNIT, KEPT_QTY } from "./LineValue.ts";

/**
 * SQL: what customers were billed for that will not ship (docs/departures.md, "Billed ahead and
 * shipped short"), one row per invoice line to credit. Worked out as things stand, so a credit
 * note, a shipment or a line opened again takes its row off.
 *
 * - `goods`: quantity billed ahead on an order line that is no longer open. It is laid against
 *   the invoices that billed it, the latest first, up to what credit notes left of each. A lot
 *   price is one sum whatever ships, so a lot line is here only when none of it shipped.
 * - `deposit`: what is left of a deposit whose order is no longer open.
 */
export const BILLED_NOT_SHIPPED = `
  SELECT 'goods' AS kind, sol.order_no, sol.line_no, i.customer_code, b.description,
         i.invoice_no, i.status, i.invoice_date, i.currency_code, i.exchange_rate, b.id AS invoice_line_id,
         least(b.room, b.left_over - b.above) AS quantity,
         round(b.goods_value * least(b.room, b.left_over - b.above) / b.quantity, 2) AS goods
  FROM (
    SELECT il.*, short.left_over, ${KEPT_QTY("il")} AS room,
           coalesce(sum(${KEPT_QTY("il")}) OVER (
             PARTITION BY il.sales_order_line_id ORDER BY il.id DESC
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS above
    FROM (
      SELECT l.id, ${BILLED_AHEAD_LEFT("l.id")} AS left_over
      FROM sales_order_lines l
      WHERE l.status <> 'open'
        AND l.id IN (SELECT ba.sales_order_line_id FROM invoice_lines ba WHERE ba.bills_ahead)
        AND NOT (l.despatched_qty > 0 AND ${IS_LOT_UNIT("l.price_unit_code")})
    ) short
    JOIN invoice_lines il ON il.sales_order_line_id = short.id AND il.bills_ahead
    JOIN invoices bi ON bi.id = il.invoice_id AND bi.status <> 'void'
    WHERE short.left_over > 0
  ) b
  JOIN invoices i ON i.id = b.invoice_id
  JOIN sales_order_lines sol ON sol.id = b.sales_order_line_id
  WHERE b.room > 0 AND b.left_over > b.above AND b.goods_value > 0
  UNION ALL
  SELECT 'deposit', d.deposit_order_no, NULL, d.customer_code, dl.description,
         d.invoice_no, d.status, d.invoice_date, d.currency_code, d.exchange_rate, dl.id, NULL, ${DEPOSIT_LEFT("d")}
  FROM invoices d
  JOIN sales_orders so ON so.order_no = d.deposit_order_no
  JOIN invoice_lines dl ON dl.invoice_id = d.id AND dl.line_no = 1
  WHERE d.status <> 'void' AND so.status <> 'open' AND ${DEPOSIT_LEFT("d")} > 0`;
