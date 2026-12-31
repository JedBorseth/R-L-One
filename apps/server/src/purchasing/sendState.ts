import { IMPORT_USER } from "../orderline-import/Run.ts";

/**
 * The `PurchaseOrderSendState` of purchase order `po`, as plain SQL shared by the purchase
 * order list and the dashboard's queues so both agree: `sent` once marked as sent (even if
 * unlocked since), `changed` when an open one no longer asks for what was last sent
 * (`purchase_order_digest`), `printed` when marked printed but never sent, `not_sent` otherwise. An order
 * brought over from the old system and untouched since is `NULL`: it was sent from the old
 * system, which kept no record of it.
 */
export const PO_SEND_STATE = `(CASE
  WHEN po.status = 'open'
    AND (SELECT ps.digest IS DISTINCT FROM purchase_order_digest(po.po_no)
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
