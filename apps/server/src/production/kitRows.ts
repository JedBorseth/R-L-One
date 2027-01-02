/**
 * SQL over a kit job `w` and one of its components `k`, shared so its progress, amendments and
 * purchasing count a component alike.
 */

/** In kits assembled so far, net of returns. */
export const USED_QTY = `
  coalesce((SELECT sum(i.quantity) FROM material_issues i
            WHERE i.wo_no = w.wo_no AND i.part_id = k.part_id), 0)::float8`;

/** Allocated to the kit job, or made by its component jobs, and still holding stock. */
export const HELD_PALLETS = `
  pallets pl
  WHERE pl.part_id = k.part_id AND pl.quantity > 0
    AND (pl.works_order_no = w.wo_no
         OR pl.works_order_no IN (SELECT cw.wo_no FROM works_orders cw
                                  WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id))`;

export const HELD_QTY = `
  coalesce((SELECT sum(pl.quantity) FROM ${HELD_PALLETS}), 0)::float8`;

/** Raised for the kit job and not cancelled. */
export const PURCHASE_LINES = `
  purchase_order_lines pol
  WHERE pol.works_order_no = w.wo_no AND pol.part_id = k.part_id AND pol.status <> 'cancelled'`;

export const ON_ORDER_QTY = `
  coalesce((SELECT sum(greatest(pol.quantity - pol.received_qty, 0)) FROM ${PURCHASE_LINES}
              AND pol.status IN ('open', 'part_received')), 0)::float8`;

export const TO_MAKE_QTY = `
  coalesce((SELECT sum(greatest(cw.quantity - coalesce(
              (SELECT sum(r.quantity) FROM job_receipts r WHERE r.wo_no = cw.wo_no), 0), 0))
            FROM works_orders cw
            WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id
              AND cw.status IN ('open', 'in_progress')), 0)::float8`;
