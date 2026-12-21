/**
 * Which "Print board orders" tab a board PO `po` is on (`BoardOrderKind`): true for a job
 * order, when any line not cancelled is board for a job or a sales order line, or the PO is
 * raised against a sales order; false for stock board.
 */
export const BOARD_ORDER_IS_JOB = `(po.sales_order_no IS NOT NULL OR EXISTS (
  SELECT 1 FROM purchase_order_lines kl
  WHERE kl.po_no = po.po_no AND kl.status <> 'cancelled'
    AND (kl.works_order_no IS NOT NULL OR kl.sales_order_line_id IS NOT NULL)))`;

/** Open board POs `po` not printed or sent yet: what "Print board orders" lists. */
export const BOARD_ORDER_TO_PRINT = `po.type = 'board' AND po.status = 'open'
  AND po.printed_at IS NULL`;
