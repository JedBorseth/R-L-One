import { IMPORT_USER } from "../orderline-import/Run.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { SHIP_TO_ADDRESS } from "../transport/planningSql.ts";

/**
 * Where the supplier of purchase order `po` delivers when that is the customer: delivery address
 * `da` (none for the account's own) of account `c`. The address the PO names, else where its
 * order lines go when they all go to one place, else where its sales order goes. No row for any
 * other PO.
 */
export const PO_SHIP_TO_FROM = `
  FROM (SELECT 1) one
  LEFT JOIN sales_orders so ON so.order_no = po.sales_order_no
  LEFT JOIN delivery_addresses da
    ON da.id = coalesce(po.customer_delivery_address_id, (
      SELECT CASE WHEN count(DISTINCT coalesce(x.ship_to, 0)) = 1
                  THEN max(x.ship_to) ELSE so.delivery_address_id END
      FROM (SELECT ${LINE_SHIP_TO("sol", "o")} AS ship_to
            FROM purchase_order_lines pol
            JOIN sales_order_lines sol ON sol.id = pol.sales_order_line_id
            JOIN sales_orders o ON o.order_no = sol.order_no
            WHERE pol.po_no = po.po_no AND pol.status <> 'cancelled') x))
  JOIN customers c ON c.code = coalesce(da.customer_code, so.customer_code)
  WHERE po.deliver_to = 'customer'`;

/**
 * The customer's address purchase order `po` gives the supplier, as it is now: who and where,
 * without the phone number or contact it never prints. `NULL` when it delivers anywhere else.
 */
export const PO_CUSTOMER_ADDRESS = `(
  SELECT (${SHIP_TO_ADDRESS})::jsonb - 'phone' - 'contactName' ${PO_SHIP_TO_FROM})`;

/** The last send of purchase order `po` gave the supplier another address than it gives now. */
const SENT_ELSEWHERE = `(ps.customer_delivery_address IS NOT NULL
  AND ps.customer_delivery_address IS DISTINCT FROM ${PO_CUSTOMER_ADDRESS})`;

/**
 * The address the supplier of purchase order `po` has, when the PO now gives another; else
 * `NULL`. A send from before addresses were kept says nothing.
 */
export const PO_OLD_ADDRESS = `(
  SELECT CASE WHEN ${SENT_ELSEWHERE} THEN ps.customer_delivery_address END
  FROM purchase_order_sends ps WHERE ps.po_no = po.po_no
  ORDER BY ps.sent_at DESC, ps.id DESC LIMIT 1)`;

/**
 * The `PurchaseOrderSendState` of purchase order `po`, as plain SQL shared by the purchase
 * order list and the dashboard's queues so both agree: `sent` once marked as sent (even if
 * unlocked since), `changed` when an open one no longer asks for what was last sent
 * (`purchase_order_digest`) or goes to another address, `printed` when marked printed but never
 * sent, `not_sent` otherwise. An order brought over from the old system and untouched since is
 * `NULL`: it was sent from the old system, which kept no record of it.
 */
export const PO_SEND_STATE = `(CASE
  WHEN po.status = 'open'
    AND (SELECT ps.digest IS DISTINCT FROM purchase_order_digest(po.po_no) OR ${SENT_ELSEWHERE}
         FROM purchase_order_sends ps WHERE ps.po_no = po.po_no
         ORDER BY ps.sent_at DESC, ps.id DESC LIMIT 1) THEN 'changed'
  WHEN EXISTS (SELECT 1 FROM purchase_order_sends ps WHERE ps.po_no = po.po_no) THEN 'sent'
  WHEN po.printed_at IS NOT NULL THEN 'printed'
  WHEN po.created_by = '${IMPORT_USER.id}' THEN NULL
  ELSE 'not_sent' END)`;

/** Board PO `po` still being put together: open, delivered here, not printed or sent. */
export const UNSENT_BOARD_PO = `po.type = 'board' AND po.status = 'open'
  AND po.deliver_to = 'company' AND ${PO_SEND_STATE} IS NOT DISTINCT FROM 'not_sent'`;

/** Open sundry POs not yet sent to the supplier ("Sundry POs not sent" on the dashboard). */
export const SUNDRY_POS_NOT_SENT_WHERE = `po.type = 'sundry' AND po.status = 'open'
  AND ${PO_SEND_STATE} = 'not_sent'`;
