-- Order line flags from OrderlineBOX's sales order line (PCKt014a, PCKt001): the customer
-- takes exactly the quantity ordered (no over/under tolerance at despatch), the goods go on
-- disposable (one-way) pallets, and the print is V on flats. Shown on the order, the job
-- sheet's data and the BOL's data.
ALTER TABLE sales_order_lines
  ADD COLUMN exact_qty boolean NOT NULL DEFAULT false,
  ADD COLUMN disposable_pallets boolean NOT NULL DEFAULT false,
  ADD COLUMN v_on_flats boolean NOT NULL DEFAULT false;
