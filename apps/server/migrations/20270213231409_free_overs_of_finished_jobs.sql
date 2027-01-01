-- Boxes made over an order stayed held by the finished job after the order line had all shipped,
-- so no other order could use them. From now on they are freed as the line closes or the job
-- finishes (`freeOvers`, apps/server/src/production/madeStock.ts); this frees those already stuck,
-- by the same rule, and records it the same way: an allocation movement, which moves no stock,
-- and the leftover the job shows as gone to stock. Nothing is freed while the line, the job or a
-- job split off it is open, nor what stands at a customer's location.
CREATE TEMP TABLE freed_overs ON COMMIT DROP AS
SELECT pl.id AS pallet_id, pl.part_id, pl.quantity, pl.unit_cost, w.wo_no,
       EXISTS (SELECT 1 FROM pallets src
               JOIN job_receipts r ON r.id = src.source_job_receipt_id
               JOIN works_orders rw ON rw.wo_no = r.wo_no
               WHERE src.id = coalesce(pl.split_from, pl.id)
                 AND pl.works_order_no IN (rw.wo_no, rw.split_from_wo_no)) AS made
FROM works_orders w
JOIN sales_order_lines l ON l.id = w.sales_order_line_id AND l.status = 'complete'
JOIN pallets pl ON pl.works_order_no = w.wo_no AND pl.part_id = w.part_id AND pl.quantity > 0
WHERE w.status = 'complete'
  AND NOT EXISTS (SELECT 1 FROM works_orders sj
                  WHERE sj.split_from_wo_no = w.wo_no AND sj.status IN ('open', 'in_progress'))
  AND NOT EXISTS (SELECT 1 FROM reference_codes cl
                  WHERE cl.kind = 'location' AND cl.code = pl.location_code
                    AND cl.attributes ? 'customerCode');

UPDATE pallets pl SET works_order_no = NULL FROM freed_overs f WHERE pl.id = f.pallet_id;

INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost, reference,
                             stock_after)
SELECT f.part_id, f.pallet_id, 'allocation', 0, f.unit_cost,
       'WO ' || f.wo_no || ': made over the order',
       (SELECT coalesce(sum(p.quantity), 0) FROM pallets p
        WHERE p.part_id = f.part_id AND p.quantity > 0)
FROM freed_overs f ORDER BY f.pallet_id;

INSERT INTO job_leftovers (wo_no, pallet_id, part_id, quantity, unit_cost, disposition)
SELECT f.wo_no, f.pallet_id, f.part_id, f.quantity, f.unit_cost, 'stock'
FROM freed_overs f WHERE f.made ORDER BY f.pallet_id;
