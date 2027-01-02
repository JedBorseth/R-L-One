/**
 * Shared by the tooling register, the dashboard's queues and a job's board badge, so all three
 * agree.
 */

export const CURRENT_ITEMS = `specs s
  JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version`;

/**
 * Each arm repeats the expression and condition of its index (`spec_versions_die_ref_idx`,
 * `spec_versions_print_ref_idx`): inside a CASE neither can be used and every version is read for
 * every tool.
 */
export const VERSION_NAMES_TOOL = `(
  (t.kind = 'die' AND v.die_ref <> '' AND upper(btrim(v.die_ref)) = upper(t.number))
  OR (t.kind <> 'die' AND v.print_ref <> '' AND upper(btrim(v.print_ref)) = upper(t.number))
)`;

export const NEED_STATE = `(CASE
  WHEN n.dismissed_at IS NOT NULL THEN 'dismissed'
  WHEN EXISTS (SELECT 1 FROM purchase_order_lines nl
               WHERE nl.id = n.po_line_id AND nl.status <> 'cancelled') THEN 'ordered'
  ELSE 'to_order' END)`;

/** Proposal `n` still counts: its sales order, if it has one, was not cancelled. */
export const NEED_LIVE = `(n.sales_order_no IS NULL OR EXISTS (
  SELECT 1 FROM sales_orders nso
  WHERE nso.order_no = n.sales_order_no AND nso.status <> 'cancelled'))`;

export const NEEDS_TO_ORDER_WHERE = `${NEED_STATE} = 'to_order' AND ${NEED_LIVE}`;

export const TOOLING_POS_NOT_SENT_WHERE = `po.type = 'tooling' AND po.status = 'open'
  AND po.printed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM purchase_order_sends ps WHERE ps.po_no = po.po_no)`;

/**
 * The dies and plates job `w` (with its part `p`) waits for: proposals still to order, open tooling
 * PO lines, and tools its item names that need repair. `today` is an SQL date.
 */
export const jobTooling = (today: string) => `coalesce((
  SELECT json_agg(json_build_object('kind', x.kind, 'state', x.state, 'poNo', x.po_no,
                                    'dueOn', x.due_on, 'number', x.number, 'note', x.note)
                  ORDER BY x.kind, x.due_on NULLS FIRST)
  FROM (
    SELECT n.kind, 'to_order' AS state, NULL::int AS po_no, NULL::text AS due_on,
           NULL::text AS number, NULL::text AS note
    FROM tooling_needs n
    WHERE n.spec_id = (SELECT tv.spec_id FROM spec_versions tv WHERE tv.id = p.spec_version_id)
      AND (n.sales_order_no IS NULL OR n.sales_order_no = (
            SELECT tol.order_no FROM sales_order_lines tol
            WHERE tol.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)))
      AND ${NEED_STATE} = 'to_order'
    UNION ALL
    SELECT tl.tooling_kind,
           CASE WHEN tl.due_on < ${today} THEN 'late' ELSE 'on_order' END,
           tl.po_no, tl.due_on::text, NULL::text, NULL::text
    FROM purchase_order_lines tl
    WHERE tl.tooling_kind IS NOT NULL AND tl.status IN ('open', 'part_received')
      AND (SELECT tv.spec_id FROM spec_versions tv WHERE tv.id = p.spec_version_id)
          = ANY (tl.tooling_spec_ids)
    UNION ALL
    SELECT t.kind, 'repair', NULL::int, NULL::text, t.number, r.note
    FROM tooling t
    JOIN tooling_repairs r ON r.tooling_id = t.id AND r.repaired_at IS NULL
    JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
    WHERE w.status IN ('open', 'in_progress') AND ${VERSION_NAMES_TOOL}
  ) x), '[]'::json)`;

/** Jobs not finished whose item names it, and order lines still to make with no job yet. */
export const TOOL_USES = `(
  SELECT ul.order_no AS sales_order_no, ul.line_no, w.wo_no, s.item_no AS spec_no,
         c.code AS customer_code, c.name AS customer_name, w.due_on
  FROM works_orders w
  JOIN parts p ON p.id = w.part_id
  JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  JOIN specs s ON s.id = v.spec_id
  LEFT JOIN sales_order_lines ul ON ul.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders uso ON uso.order_no = ul.order_no
  LEFT JOIN customers c ON c.code = coalesce(uso.customer_code, p.customer_code)
  WHERE w.status IN ('open', 'in_progress') AND ${VERSION_NAMES_TOOL}
  UNION ALL
  SELECT ul.order_no, ul.line_no, NULL::int, s.item_no, c.code, c.name, ul.due_on
  FROM sales_order_lines ul
  JOIN sales_orders uso ON uso.order_no = ul.order_no
  JOIN parts p ON p.id = ul.part_id
  JOIN spec_versions v ON v.id = p.spec_version_id
  JOIN specs s ON s.id = v.spec_id
  JOIN customers c ON c.code = uso.customer_code
  WHERE ul.status = 'open' AND uso.status = 'open'
    AND ul.order_type IN ('sales_and_works', 'works_only')
    AND ul.quantity > ul.despatched_qty
    AND NOT EXISTS (SELECT 1 FROM works_orders uw
                    WHERE uw.sales_order_line_id = ul.id AND uw.status <> 'cancelled')
    AND ${VERSION_NAMES_TOOL}
)`;

export const TOOL_ON_ORDER = `EXISTS (
  SELECT 1 FROM purchase_order_lines rl
  WHERE rl.tooling_id = t.id AND rl.status IN ('open', 'part_received'))`;

/** Flagged, needed by an open order line or job, and not yet on a tooling PO line. */
export const TOOLS_TO_REPAIR_COUNT = `(SELECT count(*)::int FROM tooling t
  JOIN tooling_repairs r ON r.tooling_id = t.id AND r.repaired_at IS NULL
  WHERE EXISTS (SELECT 1 FROM ${TOOL_USES} u) AND NOT ${TOOL_ON_ORDER})`;
