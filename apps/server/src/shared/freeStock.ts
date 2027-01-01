import { PO_SEND_STATE } from "../purchasing/sendState.ts";
import { outstandingDeliveries } from "../sales/deliveries.ts";
import { AT_CUSTOMER_LOCATION } from "./customerLocations.ts";

/*
 * Free stock is promised once (docs/departures.md, "Free stock is promised to one delivery at a
 * time"): an item's free pallets go to its open deliveries in due order, each taking what its
 * line's own job pallets leave short. Shipping, the dashboard's tile, the order page, the stages
 * and the Delivery schedule all read it here, so what they call ready adds up to what is there.
 */

/**
 * The back-to-back PO (not cancelled) whose supplier delivers order line `lineId` straight to
 * the customer, so the line may ship with no stock (a drop-ship); null when there is none.
 */
export const DROP_SHIP_PO = (lineId: string) => `
  SELECT min(po.po_no) FROM purchase_order_lines pol
  JOIN purchase_orders po ON po.po_no = pol.po_no
  WHERE pol.sales_order_line_id = ${lineId} AND po.type = 'back_to_back'
    AND po.deliver_to = 'customer' AND po.status <> 'cancelled' AND pol.status <> 'cancelled'`;

/**
 * `DropShipSupply` of order line `lineId` as JSON, null when no supplier delivers it straight to
 * the customer.
 */
export const DROP_SHIP_SUPPLY = (lineId: string) => `
  (SELECT json_build_object(
     'poNo', po.po_no,
     'supplierName', (SELECT su.name FROM suppliers su WHERE su.code = po.supplier_code),
     'notSent', ${PO_SEND_STATE} IS NOT DISTINCT FROM 'not_sent' AND ds.received = 0,
     'delivered', CASE WHEN ds.closed AND ds.received > 0
                       THEN greatest(ds.received - shipped_direct(${lineId}, NULL), 0)::float8 END)
   FROM direct_supply(${lineId}) ds JOIN purchase_orders po ON po.po_no = ds.po_no)`;

/** The free stock of part `partId`: on no job's pallets, and not already at the customer. */
export const FREE_STOCK = (partId: string) => `
  coalesce((SELECT sum(fp.quantity) FROM pallets fp
            WHERE fp.part_id = ${partId} AND fp.works_order_no IS NULL AND fp.quantity > 0
              AND NOT ${AT_CUSTOMER_LOCATION("fp")}), 0)`;

/**
 * CTEs ending in `claims`: per delivery still owed (`line_id`, and `seq`, null for one no
 * instalment calls off),
 *
 * - `before`: the pieces of its part's free stock that other lines' earlier deliveries take;
 * - `ready`: what of it could ship now, with the deliveries before it served: its line's own job
 *   pallets, then free stock. All of it when the supplier delivers it, which takes none of ours.
 *
 * `parts` narrows it to the open lines (`ol`) of the parts asked about. It must let through every
 * line of such a part: one left out would leave its stock to the others.
 */
export const FREE_STOCK_CLAIMS = (parts = "true") => `
  owed AS (
    SELECT ol.id AS line_id, ol.part_id, ol.order_no, ol.line_no, od.seq, od.due_on, od.quantity,
           sum(od.quantity) OVER (PARTITION BY ol.id ORDER BY od.due_on, od.seq NULLS LAST
                                  ROWS UNBOUNDED PRECEDING) AS upto,
           (${DROP_SHIP_PO("ol.id")}) IS NOT NULL AS direct,
           coalesce((SELECT sum(pa.quantity) FROM works_orders ow
                     JOIN pallets pa ON pa.works_order_no = ow.wo_no
                     WHERE ow.sales_order_line_id = ol.id AND pa.part_id = ol.part_id
                       AND pa.quantity > 0 AND NOT ${AT_CUSTOMER_LOCATION("pa")}), 0) AS job_stock
    FROM sales_order_lines ol
    CROSS JOIN LATERAL (${outstandingDeliveries("ol")}) od
    WHERE ol.status = 'open' AND ${parts}
  ), short AS (
    SELECT o.*, CASE WHEN o.direct THEN 0
                     ELSE greatest(o.upto - o.job_stock, 0)
                          - greatest(o.upto - o.quantity - o.job_stock, 0) END AS claim
    FROM owed o
  ), claims AS MATERIALIZED (
    SELECT s.line_id, s.seq,
           sum(s.claim) OVER of_part
           - sum(s.claim) OVER (PARTITION BY s.line_id ORDER BY s.due_on, s.seq NULLS LAST
                                ROWS UNBOUNDED PRECEDING) AS before,
           s.quantity - s.claim
           + least(s.claim, greatest(${FREE_STOCK("s.part_id")}
                                     - (sum(s.claim) OVER of_part - s.claim), 0)) AS ready
    FROM short s
    WINDOW of_part AS (PARTITION BY s.part_id
                       ORDER BY s.due_on, s.order_no, s.line_no, s.seq NULLS LAST
                       ROWS UNBOUNDED PRECEDING)
  )`;

/**
 * The free stock of open line `l`'s part that the deliveries due before its last one leave it
 * (`l` an alias with `id` and `part_id`).
 */
export const FREE_STOCK_LEFT = (l: string) => `
  (CASE WHEN ${FREE_STOCK(`${l}.part_id`)} = 0 THEN 0
        ELSE greatest(${FREE_STOCK(`${l}.part_id`)} - coalesce((
               WITH ${FREE_STOCK_CLAIMS(`ol.part_id = ${l}.part_id`)}
               SELECT max(claims.before) FROM claims WHERE claims.line_id = ${l}.id), 0), 0) END)`;

/**
 * What of open line `l` free stock could ship now, over all its deliveries: each has what those due
 * before it leave, so an instalment due first is ready though later ones, or other lines', are not.
 * Nothing for a line the supplier ships direct. For a line with no job.
 */
export const FREE_STOCK_READY = (l: string) => `
  (CASE WHEN ${FREE_STOCK(`${l}.part_id`)} = 0 OR (${DROP_SHIP_PO(`${l}.id`)}) IS NOT NULL THEN 0
        ELSE coalesce((
               WITH ${FREE_STOCK_CLAIMS(`ol.part_id = ${l}.part_id`)}
               SELECT sum(claims.ready) FROM claims WHERE claims.line_id = ${l}.id), 0) END)`;
