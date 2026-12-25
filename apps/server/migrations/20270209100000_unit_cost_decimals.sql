-- What one piece costs is kept to 8 decimals: 100,000 labels at $4.54 a thousand are $0.00454
-- each, which 4 decimals rounded to $0.0045, putting $454 of labels into stock at $450. The
-- columns a pallet's cost is copied through widen together. Rows already saved keep the cost
-- they were rounded to.
ALTER TABLE pallets ALTER COLUMN unit_cost TYPE numeric(18, 8);
ALTER TABLE stock_movements ALTER COLUMN unit_cost TYPE numeric(18, 8);
ALTER TABLE material_issues ALTER COLUMN unit_cost TYPE numeric(18, 8);
ALTER TABLE job_receipts ALTER COLUMN unit_cost TYPE numeric(18, 8);
ALTER TABLE job_leftovers ALTER COLUMN unit_cost TYPE numeric(18, 8);
ALTER TABLE stocktake_lines ALTER COLUMN unit_cost TYPE numeric(18, 8);
ALTER TABLE customer_return_lines ALTER COLUMN unit_cost TYPE numeric(18, 8);

-- A sheet is often a third of a square foot over (40" x 48" is 13 1/3 ft²): kept to 8 decimals,
-- a PO line comes to what Board to order said it would.
ALTER TABLE purchase_order_lines ALTER COLUMN sheet_ft2 TYPE numeric(18, 8);
