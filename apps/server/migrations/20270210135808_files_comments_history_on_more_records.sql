-- History, files and comments on the records added after those features (audit D-18, O-10):
-- supplier invoices, goods receipts, returns both ways, trips and CRM tasks.

-- History (docs/change-history.md). Nothing is made up for the past: a record made before this
-- shows the changes from here on.
SELECT record_history('purchase_invoices');
SELECT record_history('purchase_invoice_lines', 'purchase_invoices', 'invoice_id', 'description');
SELECT record_history('goods_receipts');
SELECT record_history('goods_receipt_lines', 'goods_receipts', 'grn_no');
SELECT record_history('supplier_returns');
SELECT record_history('customer_returns');
SELECT record_history('customer_return_lines', 'customer_returns', 'return_id');
-- Not its stops: each change to their order rewrites every one of them.
SELECT record_history('trips');
SELECT record_history('crm_tasks');

-- Files (docs/attachments.md).
ALTER TABLE attachments
  ADD COLUMN purchase_invoice_id integer REFERENCES purchase_invoices (id) ON DELETE CASCADE,
  ADD COLUMN grn_no              integer REFERENCES goods_receipts (grn_no) ON DELETE CASCADE,
  ADD COLUMN supplier_return_id  integer REFERENCES supplier_returns (id) ON DELETE CASCADE,
  ADD COLUMN customer_return_id  integer REFERENCES customer_returns (id) ON DELETE CASCADE,
  ADD COLUMN trip_no             integer REFERENCES trips (trip_no) ON DELETE CASCADE,
  ADD COLUMN crm_task_id         integer REFERENCES crm_tasks (id) ON DELETE CASCADE,
  DROP CONSTRAINT attachments_one_record,
  ADD CONSTRAINT attachments_one_record CHECK (
    num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                 despatch_no, tooling_id, purchase_invoice_id, grn_no, supplier_return_id,
                 customer_return_id, trip_no, crm_task_id, complaint_id) = 1
  );

CREATE INDEX attachments_purchase_invoice_idx ON attachments (purchase_invoice_id)
  WHERE purchase_invoice_id IS NOT NULL;
CREATE INDEX attachments_grn_idx ON attachments (grn_no) WHERE grn_no IS NOT NULL;
CREATE INDEX attachments_supplier_return_idx ON attachments (supplier_return_id)
  WHERE supplier_return_id IS NOT NULL;
CREATE INDEX attachments_customer_return_idx ON attachments (customer_return_id)
  WHERE customer_return_id IS NOT NULL;
CREATE INDEX attachments_trip_idx ON attachments (trip_no) WHERE trip_no IS NOT NULL;
CREATE INDEX attachments_crm_task_idx ON attachments (crm_task_id) WHERE crm_task_id IS NOT NULL;

-- Comments, and watching (docs/notifications.md): the kinds in COMMENT_KINDS.
ALTER TABLE comments
  DROP CONSTRAINT comments_record_kind_check,
  ADD CONSTRAINT comments_record_kind_check CHECK (record_kind IN (
    'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job', 'purchaseOrder', 'despatch',
    'invoice', 'supplierInvoice', 'goodsReceipt', 'supplierReturn', 'customerReturn', 'trip',
    'crmTask', 'complaint'
  ));
ALTER TABLE record_watches
  DROP CONSTRAINT record_watches_record_kind_check,
  ADD CONSTRAINT record_watches_record_kind_check CHECK (record_kind IN (
    'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job', 'purchaseOrder', 'despatch',
    'invoice', 'supplierInvoice', 'goodsReceipt', 'supplierReturn', 'customerReturn', 'trip',
    'crmTask', 'complaint'
  ));

-- The two of these staff can delete take their watches with them.
CREATE TRIGGER record_watches_forget AFTER DELETE ON purchase_invoices
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('supplierInvoice', 'id');
CREATE TRIGGER record_watches_forget AFTER DELETE ON crm_tasks
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('crmTask', 'id');
