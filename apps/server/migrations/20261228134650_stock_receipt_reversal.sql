-- Finished stock booked off a job can be reversed while its pallets are untouched, and stock
-- booked beyond what the job made carries the reason staff gave.
--
-- A reversal is its own receipt row with the negative quantity, pointing at the receipt it
-- reverses, so every sum of a job's receipts nets it out and the history stays append-only.
ALTER TABLE job_receipts
  ADD COLUMN reversal_of integer REFERENCES job_receipts (id),
  ADD COLUMN reason text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX job_receipts_reversal_idx ON job_receipts (reversal_of)
  WHERE reversal_of IS NOT NULL;
ALTER TABLE job_receipts DROP CONSTRAINT job_receipts_quantity_check;
ALTER TABLE job_receipts ADD CONSTRAINT job_receipts_quantity_check CHECK (
  (reversal_of IS NULL AND quantity > 0) OR (reversal_of IS NOT NULL AND quantity < 0));

-- Jobs for stock went in at no cost. They now carry the spec's cost at the job's quantity (its
-- break at or below the quantity, else its smallest break); stock already booked keeps its cost.
UPDATE works_orders w
SET unit_cost = coalesce(
  (SELECT b.total_cost_per_1000 / 1000 FROM spec_qty_breaks b
   WHERE b.spec_version_id = p.spec_version_id AND b.total_cost_per_1000 IS NOT NULL
     AND b.quantity <= w.quantity
   ORDER BY b.quantity DESC LIMIT 1),
  (SELECT b.total_cost_per_1000 / 1000 FROM spec_qty_breaks b
   WHERE b.spec_version_id = p.spec_version_id AND b.total_cost_per_1000 IS NOT NULL
   ORDER BY b.quantity LIMIT 1))
FROM parts p
WHERE p.id = w.part_id AND w.sales_order_line_id IS NULL AND w.kit_wo_no IS NULL
  AND w.unit_cost IS NULL AND p.spec_version_id IS NOT NULL;
