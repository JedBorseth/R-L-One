-- Complaints (docs/departures.md, "Complaints are a record of their own"): what a customer was
-- unhappy with, against an order or BOL, and what was done about it: the return, the redo order
-- or job, and the credit note, on one record.

-- Reasons to pick from. Staff add, rename or retire them on Setup > Codes.
DO $$
DECLARE
  def text;
  kinds text[];
BEGIN
  -- Rebuilt from the constraint as it stands (as 20261222000000_supplier_details.sql does).
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conrelid = 'reference_codes'::regclass AND c.conname = 'reference_codes_kind_check';
  kinds := array(
    SELECT DISTINCT k FROM unnest(
      string_to_array(coalesce((regexp_match(def, '''\{([^}]*)\}'''))[1], ''), ',')
      || array(SELECT m[1] FROM regexp_matches(def, '''([a-z_]+)''::text', 'g') m)
      || ARRAY['complaint_reason']
    ) AS k
    WHERE k <> ''
  );
  ALTER TABLE reference_codes DROP CONSTRAINT reference_codes_kind_check;
  EXECUTE format(
    'ALTER TABLE reference_codes ADD CONSTRAINT reference_codes_kind_check CHECK (kind = ANY (%L::text[]))',
    kinds
  );
END $$;

INSERT INTO reference_codes (kind, code, description, sort_order) VALUES
  ('complaint_reason', 'DAMAGED', 'Damaged', 1),
  ('complaint_reason', 'QUALITY', 'Quality fault', 2),
  ('complaint_reason', 'PRINT', 'Print fault', 3),
  ('complaint_reason', 'SIZE', 'Wrong size', 4),
  ('complaint_reason', 'WRONG', 'Wrong item sent', 5),
  ('complaint_reason', 'SHORT', 'Short delivered', 6),
  ('complaint_reason', 'LATE', 'Late', 7),
  ('complaint_reason', 'OTHER', 'Other', 8)
ON CONFLICT (kind, code) DO NOTHING;

CREATE TABLE complaints (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code  text NOT NULL REFERENCES customers (code) ON UPDATE CASCADE,
  -- What it is about, when it is about a shipment or an order.
  order_no       integer REFERENCES sales_orders (order_no),
  despatch_no    integer REFERENCES despatch_notes (despatch_no),
  reason_code    text NOT NULL,
  reason_k       text GENERATED ALWAYS AS ('complaint_reason') STORED,
  notes          text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  raised_on      date NOT NULL,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  -- What was done about it, usually written when it is closed.
  outcome        text NOT NULL DEFAULT '' CHECK (length(outcome) <= 4000),
  closed_at      timestamptz,
  closed_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_by     text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  FOREIGN KEY (reason_k, reason_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX complaints_customer_idx ON complaints (customer_code, raised_on);
CREATE INDEX complaints_order_idx ON complaints (order_no) WHERE order_no IS NOT NULL;
CREATE INDEX complaints_despatch_idx ON complaints (despatch_no) WHERE despatch_no IS NOT NULL;
CREATE INDEX complaints_open_idx ON complaints (raised_on) WHERE status = 'open';

-- What was done about a complaint: one row per return, redo order, redo job or credit note.
CREATE TABLE complaint_links (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  complaint_id    integer NOT NULL REFERENCES complaints (id) ON DELETE CASCADE,
  return_no       integer REFERENCES customer_returns (id) ON DELETE CASCADE,
  order_no        integer REFERENCES sales_orders (order_no) ON DELETE CASCADE,
  wo_no           integer REFERENCES works_orders (wo_no) ON DELETE CASCADE,
  credit_note_no  integer REFERENCES invoices (invoice_no) ON DELETE CASCADE,
  created_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT complaint_links_one_record
    CHECK (num_nonnulls(return_no, order_no, wo_no, credit_note_no) = 1),
  UNIQUE (complaint_id, return_no),
  UNIQUE (complaint_id, order_no),
  UNIQUE (complaint_id, wo_no),
  UNIQUE (complaint_id, credit_note_no)
);
CREATE INDEX complaint_links_return_idx ON complaint_links (return_no) WHERE return_no IS NOT NULL;
CREATE INDEX complaint_links_order_idx ON complaint_links (order_no) WHERE order_no IS NOT NULL;
CREATE INDEX complaint_links_job_idx ON complaint_links (wo_no) WHERE wo_no IS NOT NULL;
CREATE INDEX complaint_links_credit_idx ON complaint_links (credit_note_no)
  WHERE credit_note_no IS NOT NULL;

SELECT record_history('complaints');
SELECT record_history('complaint_links', 'complaints', 'complaint_id');

-- Comments, watching and files on a complaint, as on the other records.
ALTER TABLE comments DROP CONSTRAINT comments_record_kind_check;
ALTER TABLE comments ADD CONSTRAINT comments_record_kind_check CHECK (record_kind IN (
  'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job',
  'purchaseOrder', 'despatch', 'invoice', 'trip', 'complaint'));
ALTER TABLE record_watches DROP CONSTRAINT record_watches_record_kind_check;
ALTER TABLE record_watches ADD CONSTRAINT record_watches_record_kind_check CHECK (record_kind IN (
  'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job',
  'purchaseOrder', 'despatch', 'invoice', 'trip', 'complaint'));

ALTER TABLE attachments
  ADD COLUMN complaint_id integer REFERENCES complaints (id) ON DELETE CASCADE,
  DROP CONSTRAINT attachments_one_record,
  ADD CONSTRAINT attachments_one_record CHECK (
    num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                 despatch_no, tooling_id, complaint_id) = 1
  );
CREATE INDEX attachments_complaint_idx ON attachments (complaint_id)
  WHERE complaint_id IS NOT NULL;

SELECT track_live_changes();
