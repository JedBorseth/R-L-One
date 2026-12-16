-- Files attached to records (docs/attachments.md): artwork, drawings, customer POs, photos and
-- PDFs, on customers, quotes, specs, sales orders, jobs, purchase orders, suppliers and
-- despatches. One table for every kind of record: each row names exactly one record through
-- its own foreign key, so a renamed code follows along and a deleted record takes its files
-- with it. Like the signed proof of delivery (despatch_proofs), the file lives in Postgres:
-- no object storage is set up, so the size is capped, and the content column is read only
-- when someone opens or downloads the file.
CREATE TABLE attachments (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code   text REFERENCES customers (code) ON UPDATE CASCADE ON DELETE CASCADE,
  quote_id        integer REFERENCES quotes (id) ON DELETE CASCADE,
  spec_id         integer REFERENCES specs (id) ON DELETE CASCADE,
  order_no        integer REFERENCES sales_orders (order_no) ON DELETE CASCADE,
  wo_no           integer REFERENCES works_orders (wo_no) ON DELETE CASCADE,
  po_no           integer REFERENCES purchase_orders (po_no) ON DELETE CASCADE,
  supplier_code   text REFERENCES suppliers (code) ON UPDATE CASCADE ON DELETE CASCADE,
  despatch_no     integer REFERENCES despatch_notes (despatch_no) ON DELETE CASCADE,
  file_name       text NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 200),
  content_type    text NOT NULL CHECK (length(content_type) BETWEEN 1 AND 120),
  size_bytes      integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  content         bytea NOT NULL,
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  uploaded_by     text REFERENCES auth_user (id),
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  updated_by      text REFERENCES auth_user (id),
  updated_at      timestamptz,
  CHECK (num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                      despatch_no) = 1)
);

CREATE INDEX attachments_customer_idx ON attachments (customer_code) WHERE customer_code IS NOT NULL;
CREATE INDEX attachments_quote_idx ON attachments (quote_id) WHERE quote_id IS NOT NULL;
CREATE INDEX attachments_spec_idx ON attachments (spec_id) WHERE spec_id IS NOT NULL;
CREATE INDEX attachments_order_idx ON attachments (order_no) WHERE order_no IS NOT NULL;
CREATE INDEX attachments_wo_idx ON attachments (wo_no) WHERE wo_no IS NOT NULL;
CREATE INDEX attachments_po_idx ON attachments (po_no) WHERE po_no IS NOT NULL;
CREATE INDEX attachments_supplier_idx ON attachments (supplier_code) WHERE supplier_code IS NOT NULL;
CREATE INDEX attachments_despatch_idx ON attachments (despatch_no) WHERE despatch_no IS NOT NULL;

-- PDFs, photos and office files are already compressed: store them out of line without
-- trying again.
ALTER TABLE attachments ALTER COLUMN content SET STORAGE EXTERNAL;

-- Put the new table in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
