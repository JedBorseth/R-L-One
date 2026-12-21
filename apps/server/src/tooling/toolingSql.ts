/**
 * Tooling to order and tooling on order (Trello card 69), as plain SQL fragments shared by the
 * tooling register, the dashboard's queues and a job's board badge, so all three agree.
 */

/**
 * The `ToolingNeedState` of proposal `n`: dismissed, on a tooling PO line that is not
 * cancelled, else still to order.
 */
export const NEED_STATE = `(CASE
  WHEN n.dismissed_at IS NOT NULL THEN 'dismissed'
  WHEN EXISTS (SELECT 1 FROM purchase_order_lines nl
               WHERE nl.id = n.po_line_id AND nl.status <> 'cancelled') THEN 'ordered'
  ELSE 'to_order' END)`;

/** Proposal `n` still counts: its sales order, if it has one, was not cancelled. */
export const NEED_LIVE = `(n.sales_order_no IS NULL OR EXISTS (
  SELECT 1 FROM sales_orders nso
  WHERE nso.order_no = n.sales_order_no AND nso.status <> 'cancelled'))`;

/** Proposals still to order, as Tooling to order lists them. */
export const NEEDS_TO_ORDER_WHERE = `${NEED_STATE} = 'to_order' AND ${NEED_LIVE}`;

/** Open tooling POs not yet printed or sent to the supplier. */
export const TOOLING_POS_NOT_SENT_WHERE = `po.type = 'tooling' AND po.status = 'open'
  AND po.printed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM purchase_order_sends ps WHERE ps.po_no = po.po_no)`;

/**
 * The dies and plates job `w` (with its part `p`) waits for, as a JSON array of
 * `JobToolingStatus`: proposals for its item, for its sales order or none, still to order, and
 * open tooling PO lines for its item (late once due before `today`, an SQL date).
 */
export const jobTooling = (today: string) => `coalesce((
  SELECT json_agg(json_build_object('kind', x.kind, 'state', x.state, 'poNo', x.po_no,
                                    'dueOn', x.due_on)
                  ORDER BY x.kind, x.due_on NULLS FIRST)
  FROM (
    SELECT n.kind, 'to_order' AS state, NULL::int AS po_no, NULL::text AS due_on
    FROM tooling_needs n
    WHERE n.spec_id = (SELECT tv.spec_id FROM spec_versions tv WHERE tv.id = p.spec_version_id)
      AND (n.sales_order_no IS NULL OR n.sales_order_no = (
            SELECT tol.order_no FROM sales_order_lines tol WHERE tol.id = w.sales_order_line_id))
      AND ${NEED_STATE} = 'to_order'
    UNION ALL
    SELECT tl.tooling_kind,
           CASE WHEN tl.due_on < ${today} THEN 'late' ELSE 'on_order' END,
           tl.po_no, tl.due_on::text
    FROM purchase_order_lines tl
    WHERE tl.tooling_kind IS NOT NULL AND tl.status IN ('open', 'part_received')
      AND (SELECT tv.spec_id FROM spec_versions tv WHERE tv.id = p.spec_version_id)
          = ANY (tl.tooling_spec_ids)
  ) x), '[]'::json)`;
