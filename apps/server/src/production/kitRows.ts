/**
 * SQL over a kit job `w` (works_orders) and one of its components `k` (kit_job_components),
 * shared by the kit's progress, amendments and purchasing so they count a component alike.
 */

/** Issued to the kit job in kits assembled so far, net of returns. */
export const USED_QTY = `
  coalesce((SELECT sum(i.quantity) FROM material_issues i
            WHERE i.wo_no = w.wo_no AND i.part_id = k.part_id), 0)::float8`;

/**
 * Pallets `pl` of the component held for the kit, still holding stock: allocated to the kit
 * job (from stock or bought for it), or made by its component jobs.
 */
export const HELD_PALLETS = `
  pallets pl
  WHERE pl.part_id = k.part_id AND pl.quantity > 0
    AND (pl.works_order_no = w.wo_no
         OR pl.works_order_no IN (SELECT cw.wo_no FROM works_orders cw
                                  WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id))`;

export const HELD_QTY = `
  coalesce((SELECT sum(pl.quantity) FROM ${HELD_PALLETS}), 0)::float8`;

/** Purchase order lines `pol` for the component, raised for the kit job and not cancelled. */
export const PURCHASE_LINES = `
  purchase_order_lines pol
  WHERE pol.works_order_no = w.wo_no AND pol.part_id = k.part_id AND pol.status <> 'cancelled'`;

/** Still to come in on those lines. */
export const ON_ORDER_QTY = `
  coalesce((SELECT sum(greatest(pol.quantity - pol.received_qty, 0)) FROM ${PURCHASE_LINES}
              AND pol.status IN ('open', 'part_received')), 0)::float8`;

/** Still to come off the component's open jobs `cw`. */
export const TO_MAKE_QTY = `
  coalesce((SELECT sum(greatest(cw.quantity - coalesce(
              (SELECT sum(r.quantity) FROM job_receipts r WHERE r.wo_no = cw.wo_no), 0), 0))
            FROM works_orders cw
            WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id
              AND cw.status IN ('open', 'in_progress')), 0)::float8`;
