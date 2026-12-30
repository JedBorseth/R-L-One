-- Design requests (docs/departures.md, "Design requests are records"): the drawings we ask the
-- outside designer for, which the office kept on a Trello board until now.
CREATE TABLE design_requests (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  status          text NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new', 'in_progress', 'on_hold', 'review', 'done', 'cancelled')),
  title           text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  details         text NOT NULL DEFAULT '' CHECK (length(details) <= 8000),
  -- The customer or prospect on file, or who it is for as typed (`company`); neither is needed.
  customer_code   text REFERENCES customers (code) ON UPDATE CASCADE,
  company         text NOT NULL DEFAULT '' CHECK (length(company) <= 120),
  spec_id         integer REFERENCES specs (id) ON DELETE SET NULL,
  -- The box in words, as the board's cards had it.
  style           text NOT NULL DEFAULT '' CHECK (length(style) <= 120),
  inside_size     text NOT NULL DEFAULT '' CHECK (length(inside_size) <= 120),
  board           text NOT NULL DEFAULT '' CHECK (length(board) <= 120),
  closure         text NOT NULL DEFAULT '' CHECK (length(closure) <= 120),
  sheet_size      text NOT NULL DEFAULT '' CHECK (length(sheet_size) <= 120),
  print           text NOT NULL DEFAULT '' CHECK (length(print) <= 200),
  sample_needed   boolean NOT NULL DEFAULT false,
  rush            boolean NOT NULL DEFAULT false,
  -- The drawing's number, from us or the designer.
  cad_no          text NOT NULL DEFAULT '' CHECK (length(cad_no) <= 120),
  due_on          date,
  created_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- When its status last changed, and who changed it.
  moved_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  moved_at        timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX design_requests_open_idx ON design_requests (rush DESC, due_on, id)
  WHERE status NOT IN ('done', 'cancelled');
CREATE INDEX design_requests_customer_idx ON design_requests (customer_code);
CREATE INDEX design_requests_spec_idx ON design_requests (spec_id) WHERE spec_id IS NOT NULL;

SELECT record_history('design_requests');

-- Comments, watching and files on a request, as on the other records.
ALTER TABLE comments DROP CONSTRAINT comments_record_kind_check;
ALTER TABLE comments ADD CONSTRAINT comments_record_kind_check CHECK (record_kind IN (
  'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job', 'purchaseOrder', 'despatch',
  'invoice', 'supplierInvoice', 'goodsReceipt', 'supplierReturn', 'customerReturn', 'trip',
  'crmTask', 'complaint', 'quoteRequest', 'designRequest'));
ALTER TABLE record_watches DROP CONSTRAINT record_watches_record_kind_check;
ALTER TABLE record_watches ADD CONSTRAINT record_watches_record_kind_check CHECK (record_kind IN (
  'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job', 'purchaseOrder', 'despatch',
  'invoice', 'supplierInvoice', 'goodsReceipt', 'supplierReturn', 'customerReturn', 'trip',
  'crmTask', 'complaint', 'quoteRequest', 'designRequest'));

ALTER TABLE attachments
  ADD COLUMN design_request_id integer REFERENCES design_requests (id) ON DELETE CASCADE,
  DROP CONSTRAINT attachments_one_record,
  ADD CONSTRAINT attachments_one_record CHECK (
    num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                 despatch_no, tooling_id, purchase_invoice_id, grn_no, supplier_return_id,
                 customer_return_id, trip_no, crm_task_id, complaint_id, quote_request_id,
                 supplier_request_no, design_request_id) = 1
  );
CREATE INDEX attachments_design_request_idx ON attachments (design_request_id)
  WHERE design_request_id IS NOT NULL;

-- History files a file and a comment under the record it is on. Both as before, with the design
-- request added.
CREATE OR REPLACE FUNCTION attachment_history_root(file jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY[r.root_table, file ->> r.col]
  FROM (VALUES
    ('customers', 'customer_code'), ('quotes', 'quote_id'), ('specs', 'spec_id'),
    ('sales_orders', 'order_no'), ('works_orders', 'wo_no'), ('purchase_orders', 'po_no'),
    ('suppliers', 'supplier_code'), ('despatch_notes', 'despatch_no'), ('tooling', 'tooling_id'),
    ('complaints', 'complaint_id'), ('purchase_invoices', 'purchase_invoice_id'),
    ('goods_receipts', 'grn_no'), ('supplier_returns', 'supplier_return_id'),
    ('customer_returns', 'customer_return_id'), ('trips', 'trip_no'),
    ('crm_tasks', 'crm_task_id'), ('quote_requests', 'quote_request_id'),
    ('supplier_requests', 'supplier_request_no'), ('design_requests', 'design_request_id')
  ) AS r (root_table, col)
  WHERE file ->> r.col IS NOT NULL
$$;
CREATE OR REPLACE FUNCTION comment_history_root(comment jsonb) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT CASE comment ->> 'record_kind'
    WHEN 'quote' THEN (SELECT ARRAY['quotes', id::text] FROM quotes
                       WHERE quote_no = (comment ->> 'record_key')::int)
    WHEN 'invoice' THEN (SELECT ARRAY['invoices', id::text] FROM invoices
                         WHERE invoice_no = (comment ->> 'record_key')::int)
    WHEN 'spec' THEN (SELECT ARRAY['specs', id::text] FROM specs
                      WHERE item_no = comment ->> 'record_key')
    ELSE (SELECT ARRAY[r.root_table, comment ->> 'record_key']
          FROM (VALUES
            ('customer', 'customers'), ('supplier', 'suppliers'), ('salesOrder', 'sales_orders'),
            ('job', 'works_orders'), ('purchaseOrder', 'purchase_orders'),
            ('despatch', 'despatch_notes'), ('supplierInvoice', 'purchase_invoices'),
            ('goodsReceipt', 'goods_receipts'), ('supplierReturn', 'supplier_returns'),
            ('customerReturn', 'customer_returns'), ('trip', 'trips'),
            ('complaint', 'complaints'), ('crmTask', 'crm_tasks'),
            ('quoteRequest', 'quote_requests'), ('designRequest', 'design_requests')
          ) AS r (kind, root_table)
          WHERE r.kind = comment ->> 'record_kind')
  END
$$;
UPDATE change_history_tables SET skipped_columns = skipped_columns || 'design_request_id'::text
WHERE table_name = 'attachments';
UPDATE change_history_tables
SET skipped_columns = skipped_columns || ARRAY['moved_by', 'moved_at']
WHERE table_name = 'design_requests';
SELECT track_change_history();

SELECT track_live_changes();
