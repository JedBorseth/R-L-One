-- Sheets a customer sends in for a labour-only job. They are the customer's: the receipt says they
-- came, against the job, and nothing goes into stock or into the job's cost.
CREATE TABLE customer_sheet_receipts (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no          integer NOT NULL REFERENCES works_orders (wo_no),
  sheets         integer NOT NULL CHECK (sheets > 0),
  -- What they are: grade, size, print, as the customer's slip says it.
  description    text NOT NULL DEFAULT '',
  -- The customer's packing slip or their own PO.
  reference      text NOT NULL DEFAULT '',
  location_code  text,
  location_k     text GENERATED ALWAYS AS ('location') STORED,
  received_on    date NOT NULL,
  created_by     text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  -- Entered by mistake: kept, but not shown or counted.
  removed_by     text REFERENCES auth_user (id) ON DELETE SET NULL,
  removed_at     timestamptz,
  FOREIGN KEY (location_k, location_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX customer_sheet_receipts_job_idx ON customer_sheet_receipts (wo_no)
  WHERE removed_at IS NULL;

SELECT track_live_changes();
