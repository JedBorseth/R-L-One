-- Indexes for queries that scanned whole tables. Adds indexes only; no data or columns change.

-- Crediting an invoice sums earlier credits of each line (InvoiceService.credit).
CREATE INDEX invoice_lines_credited_line_idx ON invoice_lines (credited_line_id)
  WHERE credited_line_id IS NOT NULL;
-- What an order line has been invoiced: despatch's lot-billed check, an order's invoices.
CREATE INDEX invoice_lines_sales_order_line_idx ON invoice_lines (sales_order_line_id)
  WHERE sales_order_line_id IS NOT NULL;
-- The shop-floor poll: a machine's open operations planned up to today.
CREATE INDEX job_operations_open_plan_idx ON job_operations (machine_code, planned_on)
  WHERE completed_at IS NULL;
-- A spec version's charges, on every spec view and in the order-entry picker.
CREATE INDEX spec_charges_version_idx ON spec_charges (spec_version_id);
-- Open jobs for a part: stock figures, the stock status report, whether a spec is in use.
CREATE INDEX works_orders_part_open_idx ON works_orders (part_id)
  WHERE status IN ('open', 'in_progress');
-- Specs cut from a stock board, for that board's demand.
CREATE INDEX spec_versions_stock_board_idx ON spec_versions (stock_board_part_id)
  WHERE stock_board_part_id IS NOT NULL;
-- Pallets a goods-receipt line made.
CREATE INDEX pallets_grn_line_idx ON pallets (source_grn_line_id)
  WHERE source_grn_line_id IS NOT NULL;
-- Customer price history, for one price and for all, newest first.
CREATE INDEX customer_price_history_price_idx
  ON customer_price_history (customer_price_id, changed_at DESC, id DESC);
CREATE INDEX customer_price_history_changed_idx ON customer_price_history (changed_at DESC, id DESC);
-- A customer's CRM tasks, by due date.
CREATE INDEX crm_tasks_customer_idx ON crm_tasks (customer_code, due_on);
-- A customer's parts, for the stock reports filtered by customer.
CREATE INDEX parts_customer_idx ON parts (customer_code) WHERE customer_code IS NOT NULL;
