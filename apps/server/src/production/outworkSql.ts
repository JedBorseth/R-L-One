import { EXPECTED_ON } from "../purchasing/expectedOn.ts";

/** Null when none is live. */
export const WHOLE_ITEM_PO = `(
  SELECT bl.po_no FROM purchase_order_lines bl JOIN purchase_orders bo ON bo.po_no = bl.po_no
  WHERE bl.works_order_no = w.wo_no AND bo.type = 'back_to_back' AND bl.status <> 'cancelled'
  ORDER BY bl.id LIMIT 1)`;

/** Operation `o` of job `w` is planned, timed and booked here. */
export const IN_HOUSE = `(o.outside_process_code IS NULL AND ${WHOLE_ITEM_PO} IS NULL)`;

/** Null when it is not on order. */
export const dueBack = (alias: string) => `(
  SELECT max(${EXPECTED_ON("dl")}) FROM purchase_order_lines dl
  WHERE dl.job_operation_id = ${alias}.id AND dl.status IN ('open', 'part_received'))`;

/**
 * The last of order line `l`'s outside steps on job `wo`, or the whole item bought for it. Null
 * with nothing on order.
 */
export const LINE_DUE_BACK = `(
  SELECT max(${EXPECTED_ON("dl")}) FROM purchase_order_lines dl
  JOIN purchase_orders dpo ON dpo.po_no = dl.po_no
  WHERE dl.status IN ('open', 'part_received')
    AND ((dl.job_operation_id IS NOT NULL AND dl.works_order_no = wo.wo_no)
         OR (dpo.type = 'back_to_back'
             AND (dl.works_order_no = wo.wo_no OR dl.sales_order_line_id = l.id))))`;

/** In place of a machine. */
export const placeOf = (alias: string) =>
  `(CASE WHEN ${alias}.outside_process_code IS NULL THEN ${alias}.machine_code
         ELSE 'outwork' END)`;

/** Open, or with work sent or received: the job is not cancelled from under them. */
export const outworkPoNos = (job: string) => `ARRAY(
  SELECT DISTINCT ol.po_no FROM purchase_order_lines ol
  JOIN purchase_orders oo ON oo.po_no = ol.po_no
  WHERE ol.works_order_no = ${job}.wo_no AND ol.status <> 'cancelled'
    AND (ol.job_operation_id IS NOT NULL OR oo.type = 'back_to_back')
    AND (ol.status <> 'complete' OR ol.received_qty > 0)
  ORDER BY ol.po_no)`;
export const OUTWORK_PO_NOS = outworkPoNos("w");

/**
 * Something not stocked (a rush courier, a special label): it costs the job it names, but is none
 * of its board or outwork.
 */
export const isSundryLine = (alias: string) => `(${alias}.part_id IS NULL
  AND ${alias}.job_operation_id IS NULL
  AND EXISTS (SELECT 1 FROM purchase_orders xo
              WHERE xo.po_no = ${alias}.po_no AND xo.type = 'sundry'))`;

/** Not outwork, its whole item or a sundry. */
export const isMaterialLine = (alias: string) => `(${alias}.job_operation_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM purchase_orders mo
                  WHERE mo.po_no = ${alias}.po_no AND mo.type = 'back_to_back')
  AND NOT ${isSundryLine(alias)})`;

/**
 * Job `w`'s outwork, whole-item and sundry lines received, at the PO price in local currency. One
 * price for the lot is owed once: in full when the line is complete, until then the share received.
 * A stocked part costs the job when it is issued.
 */
export const OUTWORK_COST = `coalesce((
  SELECT sum(priced_value(cl.quantity, cl.price, cl.unit_code) * (1 - cl.discount_pct / 100)
             * (CASE WHEN priced_value(0, 1, cl.unit_code) <> 1 THEN cl.received_qty / cl.quantity
                     WHEN cl.status = 'complete' AND cl.received_qty > 0 THEN 1
                     ELSE least(cl.received_qty / cl.quantity, 1) END) * coalesce(co.exchange_rate, 1))
  FROM purchase_order_lines cl JOIN purchase_orders co ON co.po_no = cl.po_no
  WHERE cl.works_order_no = w.wo_no
    AND (cl.job_operation_id IS NOT NULL OR co.type = 'back_to_back'
         OR ${isSundryLine("cl")})), 0)`;
