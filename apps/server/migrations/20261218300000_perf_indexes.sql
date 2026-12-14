-- Indexes for the hot list and detail reads. Each names the query it serves.

-- Sales orders, newest first: all orders, or by status (SalesOrderRepo.list).
CREATE INDEX sales_orders_date_idx ON sales_orders (order_date DESC, order_no DESC);
CREATE INDEX sales_orders_status_date_idx
  ON sales_orders (status, order_date DESC, order_no DESC);

-- An order's charges (SalesOrderRepo.get and setCharges, the acknowledgement, despatch).
CREATE INDEX sales_order_charges_order_idx ON sales_order_charges (order_no, id);

-- Outstanding jobs by due date (WorksOrderRepo.list with outstandingOnly, as the dashboard
-- asks, and the planning board's drawer). Partial: closed jobs, most of the table, would
-- otherwise be read and filtered out ahead of the open ones.
CREATE INDEX works_orders_outstanding_due_idx
  ON works_orders (due_on, wo_no) WHERE status IN ('open', 'in_progress');

-- Everything planned in a date range, on any machine (WorksOrderRepo.schedule). The
-- existing (machine_code, planned_on) index serves one machine's schedule.
CREATE INDEX job_operations_planned_idx
  ON job_operations (planned_on, machine_code) WHERE planned_on IS NOT NULL;

-- Invoices, newest first (InvoiceStore.list), and the credit notes against an invoice
-- (InvoiceStore.get).
CREATE INDEX invoices_date_idx ON invoices (invoice_date DESC, created_at DESC, invoice_no DESC);
CREATE INDEX invoices_credited_idx
  ON invoices (credited_invoice_id) WHERE credited_invoice_id IS NOT NULL;

-- A despatch note's lines: the totals on every row of the despatch list, and the note
-- itself (DespatchService.list and get).
CREATE INDEX despatch_lines_despatch_idx ON despatch_lines (despatch_no);

-- Despatch notes, newest first (DespatchService.list).
CREATE INDEX despatch_notes_date_idx ON despatch_notes (despatch_date DESC, despatch_no DESC);

-- Stock movements, newest first (StockRepo.listMovements), and a pallet's movements (the
-- produced quantity of each pallet on a job, and the movement list by pallet).
CREATE INDEX stock_movements_occurred_idx ON stock_movements (occurred_at DESC, id DESC);
CREATE INDEX stock_movements_pallet_idx ON stock_movements (pallet_id, id);

-- Current specs, newest first (SpecRepo.list).
CREATE INDEX specs_archived_no_idx ON specs (archived, spec_no DESC);

-- Reversals of a material issue (the returnable quantity on each of a job's issues).
CREATE INDEX material_issues_reversal_idx
  ON material_issues (reversal_of) WHERE reversal_of IS NOT NULL;

-- A purchase order's goods receipts (PurchasingRepo.getPurchaseOrder), and purchase
-- orders newest first (PurchasingRepo.listPurchaseOrders).
CREATE INDEX goods_receipts_po_idx ON goods_receipts (po_no);
CREATE INDEX purchase_orders_date_idx ON purchase_orders (order_date DESC, po_no DESC);

-- The latest quote of a spec, per line of an order acknowledgement.
CREATE INDEX quotes_spec_idx ON quotes (spec_id, quote_no DESC) WHERE spec_id IS NOT NULL;
