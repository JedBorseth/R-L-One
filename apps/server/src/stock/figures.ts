import type * as SqlClient from "effect/sql/SqlClient";

/**
 * SQL for a part `p`'s stock figures, shared by the stock lists and reports:
 * `s.physical` and `s.allocated` from open pallets (allocated: held for a job, i.e. an
 * order's or a kit's job or board bought for a job; stock made on a stock job is free, as
 * booking it to stock leaves the pallet unallocated), `o.on_order` from open PO lines, and
 * `r.required`: the open requirement, which for a finished part is the outstanding quantity of
 * its open order lines and for a board part the sheets open jobs still need (sheets for the
 * job quantity at the spec's number out, less sheets already issued to the job).
 */
export const partFigures = (sql: SqlClient.SqlClient) => sql`
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(pl.quantity), 0) AS physical,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0) AS allocated
    FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
  ) s
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order
    FROM purchase_order_lines ol
    WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
  ) o
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN p.kind = 'finished' THEN coalesce((
        SELECT sum(greatest(l.quantity - l.despatched_qty, 0))
        FROM sales_order_lines l WHERE l.part_id = p.id AND l.status = 'open'
      ), 0)
      WHEN p.kind = 'board' THEN coalesce((
        SELECT sum(greatest(
                 ceil(w.quantity / (v.number_out_deckle * v.number_out_chop))
                 - coalesce((SELECT sum(i.quantity) FROM material_issues i
                             WHERE i.wo_no = w.wo_no AND i.part_id = p.id), 0),
                 0))
        FROM works_orders w
        JOIN parts fp ON fp.id = w.part_id
        JOIN spec_versions v ON v.id = fp.spec_version_id
        WHERE v.stock_board_part_id = p.id AND w.status IN ('open', 'in_progress')
      ), 0)
      ELSE 0
    END AS required
  ) r
`;
