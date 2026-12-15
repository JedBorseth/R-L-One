-- Stock made on a stock job (no order line, not a kit component) is free stock: booking it
-- to stock no longer allocates its pallets to the job. Release the pallets booked that way
-- before this change, so the stock lists and reports count them as free. The job stays
-- traceable through the pallet's job receipt (source_job_receipt_id).
UPDATE pallets pl
SET works_order_no = NULL
FROM works_orders w
WHERE pl.works_order_no = w.wo_no
  AND pl.part_id = w.part_id
  AND pl.source_job_receipt_id IS NOT NULL
  AND w.sales_order_line_id IS NULL
  AND w.kit_wo_no IS NULL
  AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no);
