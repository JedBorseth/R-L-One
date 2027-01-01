import { PROMISED_AHEAD } from "../production/boardPromises.ts";
import { WHOLE_ITEM_PO } from "../production/outworkSql.ts";
import { JOB_BOARD_PART } from "../production/rows.ts";
import { BOARD_FIGURES, boardState } from "../queues/boardSql.ts";
import { AT_CUSTOMER_LOCATION } from "../shared/customerLocations.ts";
import { DROP_SHIP_PO, FREE_STOCK_LEFT } from "../shared/freeStock.ts";

/*
 * How far an open order line has got, before any of it ships: one rule for "Orders by stage"
 * (OrderStageRepo) and "Orders I'm following" (FollowedLineRepo), so they always agree.
 */

/**
 * Job `w` can't start for want of board: none is here or issued to it, or it is cut from a
 * stock sheet there are none left of for it, once the jobs promised it first have theirs. (Any board still to come is missing, late or not, so
 * `boardState`'s "today" doesn't matter.)
 */
const BOARD_MISSING = `(CASE ${boardState("current_date")}
  WHEN 'to_order' THEN true WHEN 'ordered' THEN true WHEN 'late' THEN true
  WHEN 'from_stock' THEN (
    SELECT coalesce(sum(fb.quantity), 0) = 0
           OR sum(fb.quantity) <= ${PROMISED_AHEAD(JOB_BOARD_PART)}
    FROM pallets fb
    WHERE fb.part_id = ${JOB_BOARD_PART} AND fb.quantity > 0 AND fb.works_order_no IS NULL)
  ELSE false END)`;

/**
 * What `UNSHIPPED_LINE_STAGE` reads, joined to an order line `l`. Stock already at the customer
 * is not there to ship, and free stock is what the deliveries due before it leave, as Shipping
 * counts it.
 */
export const LINE_STAGE_JOINS = `
  LEFT JOIN works_orders job
    ON job.sales_order_line_id = l.id AND job.status <> 'cancelled'
  CROSS JOIN LATERAL (
    SELECT coalesce((SELECT sum(pa.quantity) FROM pallets pa
                     WHERE pa.part_id = l.part_id AND pa.quantity > 0
                       AND pa.works_order_no = job.wo_no
                       AND NOT ${AT_CUSTOMER_LOCATION("pa")}), 0)
           + ${FREE_STOCK_LEFT("l")} AS qty
  ) stock
  -- The line's job, the jobs split from it, and for a kit the jobs making its components.
  LEFT JOIN LATERAL (
    SELECT bool_or(w.status <> 'open') AS started,
           bool_or(w.split_from_wo_no IS NOT NULL AND w.status <> 'complete') AS split_to_make,
           bool_or(w.status = 'open'
                   AND (${BOARD_MISSING}
                        OR ${WHOLE_ITEM_PO} IS NOT NULL)) AS missing
    FROM works_orders w
    JOIN parts p ON p.id = w.part_id
    LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
    ${BOARD_FIGURES}
    WHERE (w.wo_no = job.wo_no OR w.kit_wo_no = job.wo_no OR w.split_from_wo_no = job.wo_no)
      AND w.status <> 'cancelled'
  ) work ON job.wo_no IS NOT NULL`;

/** The `OrderStage` of an open line `l` nothing has shipped of. */
export const UNSHIPPED_LINE_STAGE = `
  CASE
    -- The supplier delivers it straight to the customer: ready once they say it went.
    WHEN (${DROP_SHIP_PO("l.id")}) IS NOT NULL
      THEN CASE WHEN (SELECT ds.received > 0 FROM direct_supply(l.id) ds) THEN 'ready_to_ship'
                ELSE 'waiting_materials' END
    WHEN stock.qty >= l.quantity THEN 'ready_to_ship'
    WHEN job.wo_no IS NULL AND l.order_type IN ('sales_and_works', 'works_only')
      THEN 'waiting_production'
    WHEN job.wo_no IS NULL THEN 'waiting_materials'
    -- Finished a little short, or the last of it isn't on a pallet yet.
    WHEN job.status = 'complete' AND NOT coalesce(work.split_to_make, false) AND stock.qty > 0
      THEN 'ready_to_ship'
    WHEN work.started THEN 'in_production'
    WHEN work.missing THEN 'waiting_materials'
    ELSE 'waiting_production'
  END`;
