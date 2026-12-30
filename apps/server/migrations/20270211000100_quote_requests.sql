-- Quote requests (docs/departures.md, "Quote requests are records"): what somebody asked us to
-- price, who is to price it and by when. Kept on a Trello board until now.
CREATE TABLE quote_requests (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The customer or prospect on file; null for somebody who is not on file yet (`company`).
  customer_code   text REFERENCES customers (code) ON UPDATE CASCADE,
  company         text NOT NULL DEFAULT '' CHECK (length(company) <= 120),
  contact_id      integer REFERENCES contacts (id) ON DELETE SET NULL,
  contact_name    text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 120),
  contact_email   text NOT NULL DEFAULT '' CHECK (length(contact_email) <= 200),
  contact_phone   text NOT NULL DEFAULT '' CHECK (length(contact_phone) <= 60),
  title           text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  details         text NOT NULL DEFAULT '' CHECK (length(details) <= 8000),
  due_on          date,
  -- The estimator's work email, as follow-ups keep it: they need not have signed in yet.
  assigned_to     text CHECK (assigned_to = lower(assigned_to)),
  -- Where it stands follows from its quotes; only closing it is recorded.
  closed_at       timestamptz,
  closed_by       text REFERENCES auth_user (id) ON DELETE SET NULL,
  close_note      text NOT NULL DEFAULT '' CHECK (length(close_note) <= 1000),
  created_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (customer_code IS NOT NULL OR btrim(company) <> '')
);
CREATE INDEX quote_requests_open_idx ON quote_requests (due_on, id) WHERE closed_at IS NULL;
CREATE INDEX quote_requests_customer_idx ON quote_requests (customer_code);
CREATE INDEX quote_requests_assigned_idx ON quote_requests (assigned_to) WHERE closed_at IS NULL;

-- The quotes started from a request.
ALTER TABLE quotes ADD COLUMN quote_request_id integer REFERENCES quote_requests (id) ON DELETE SET NULL;
CREATE INDEX quotes_request_idx ON quotes (quote_request_id) WHERE quote_request_id IS NOT NULL;

-- The quote a supplier is asked to price something for.
ALTER TABLE supplier_requests ADD COLUMN quote_id integer REFERENCES quotes (id) ON DELETE SET NULL;
CREATE INDEX supplier_requests_quote_idx ON supplier_requests (quote_id) WHERE quote_id IS NOT NULL;

SELECT record_history('quote_requests');

-- Comments, watching and files on a request, as on the other records.
ALTER TABLE comments DROP CONSTRAINT comments_record_kind_check;
ALTER TABLE comments ADD CONSTRAINT comments_record_kind_check CHECK (record_kind IN (
  'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job', 'purchaseOrder', 'despatch',
  'invoice', 'supplierInvoice', 'goodsReceipt', 'supplierReturn', 'customerReturn', 'trip',
  'crmTask', 'complaint', 'quoteRequest'));
ALTER TABLE record_watches DROP CONSTRAINT record_watches_record_kind_check;
ALTER TABLE record_watches ADD CONSTRAINT record_watches_record_kind_check CHECK (record_kind IN (
  'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job', 'purchaseOrder', 'despatch',
  'invoice', 'supplierInvoice', 'goodsReceipt', 'supplierReturn', 'customerReturn', 'trip',
  'crmTask', 'complaint', 'quoteRequest'));

ALTER TABLE attachments
  ADD COLUMN quote_request_id integer REFERENCES quote_requests (id) ON DELETE CASCADE,
  DROP CONSTRAINT attachments_one_record,
  ADD CONSTRAINT attachments_one_record CHECK (
    num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                 despatch_no, tooling_id, purchase_invoice_id, grn_no, supplier_return_id,
                 customer_return_id, trip_no, crm_task_id, complaint_id, quote_request_id) = 1
  );
CREATE INDEX attachments_quote_request_idx ON attachments (quote_request_id)
  WHERE quote_request_id IS NOT NULL;

SELECT track_live_changes();
