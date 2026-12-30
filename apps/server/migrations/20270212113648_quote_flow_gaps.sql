-- Quote flow (docs/quoting.md, docs/notifications.md, docs/attachments.md): rate tables with a
-- start date, a reminder on the day a quote request is due, files on a supplier request, and a
-- requote's files.

-- 1. Rate changes waiting for their day: one set per table and date. `changes` holds only the
-- figures that differ, so a table saved in the meantime keeps its other figures.
CREATE TABLE quoting_rates_scheduled (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rates_key       text NOT NULL CHECK (rates_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  effective_date  date NOT NULL,
  changes         jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'object'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES auth_user (id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rates_key, effective_date)
);
CREATE INDEX quoting_rates_scheduled_due_idx ON quoting_rates_scheduled (effective_date);
INSERT INTO change_history_tables (table_name, label_column, skipped_columns, whole_columns)
VALUES ('quoting_rates_scheduled', 'rates_key', '{id,rates_key,created_by}', '{changes}');

-- The table before its last change, and the day the change started: what that change did to
-- margins. Tables saved before this have neither, so there is nothing to compare for them.
ALTER TABLE quoting_rates
  ADD COLUMN previous jsonb,
  ADD COLUMN effective_date date;
UPDATE change_history_tables SET skipped_columns = skipped_columns || 'previous'::text
WHERE table_name = 'quoting_rates';

-- 2. The day whoever prices a request was last reminded that it is due. Requests already late
-- count as reminded, so the first run does not send one for each of them.
ALTER TABLE quote_requests ADD COLUMN reminded_due_on date;
UPDATE quote_requests SET reminded_due_on = due_on WHERE due_on < current_date;

-- 3. Files on a supplier request: the drawing that goes with it.
ALTER TABLE attachments
  ADD COLUMN supplier_request_no integer REFERENCES supplier_requests (request_no) ON DELETE CASCADE,
  DROP CONSTRAINT attachments_one_record,
  ADD CONSTRAINT attachments_one_record CHECK (
    num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                 despatch_no, tooling_id, purchase_invoice_id, grn_no, supplier_return_id,
                 customer_return_id, trip_no, crm_task_id, complaint_id, quote_request_id,
                 supplier_request_no) = 1
  );
CREATE INDEX attachments_supplier_request_idx ON attachments (supplier_request_no)
  WHERE supplier_request_no IS NOT NULL;

-- History files a file under the record it is on: here the request too. As before, with it added.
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
    ('supplier_requests', 'supplier_request_no')
  ) AS r (root_table, col)
  WHERE file ->> r.col IS NOT NULL
$$;
UPDATE change_history_tables SET skipped_columns = skipped_columns || 'supplier_request_no'::text
WHERE table_name = 'attachments';
SELECT track_change_history();

-- 4. Requotes made before this left the quote's files on the older version. Those still open and
-- not yet an item get a copy of their older versions' files, sharing the stored content. A file
-- the requote already has (copied, or added again by hand) is left out.
INSERT INTO attachments (quote_id, file_name, content_type, size_bytes, content, storage_key, note,
                         uploaded_by, uploaded_at, original_quote, source_path, drawing, revision,
                         approved_at, approved_by, copied_from_id)
SELECT DISTINCT ON (q.id, a.file_name, a.size_bytes)
       q.id, a.file_name, a.content_type, a.size_bytes, a.content, a.storage_key, a.note,
       a.uploaded_by, a.uploaded_at, a.original_quote, a.source_path, a.drawing, a.revision,
       a.approved_at, a.approved_by, a.id
FROM quotes q
JOIN quotes older ON coalesce(older.family_id, older.id) = q.family_id AND older.id < q.id
JOIN attachments a ON a.quote_id = older.id
WHERE q.requote_of_id IS NOT NULL AND q.status IN ('draft', 'sent') AND q.spec_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM attachments d WHERE d.quote_id = q.id
      AND (d.copied_from_id = a.id OR d.id = a.copied_from_id
           OR d.copied_from_id = a.copied_from_id
           OR (d.file_name = a.file_name AND d.size_bytes = a.size_bytes)))
ORDER BY q.id, a.file_name, a.size_bytes, a.approved_at DESC NULLS LAST, a.id DESC
ON CONFLICT DO NOTHING;

SELECT track_live_changes();
