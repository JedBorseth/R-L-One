-- Production booking rules from the owner's go-live questionnaire (2026-12-14):
--   P4  downtime and waste reasons to pick from (optional on a booking)
--   P5  every booking names the operator
--   P7  material issues record damaged or short sheets, and a substitute board
--   P11 completing a job with stock on hand closes its order line; the leftover goes to
--       waste (charged to the order) or to stock
-- See docs/orderline-departures.md ("Booking rules").

-- Two new code tables. The kind list is rebuilt from the constraint as it stands, so kinds
-- other migrations add are kept whatever order they run in.
DO $$
DECLARE
  kinds text[];
BEGIN
  SELECT array_agg(DISTINCT m[1]) INTO kinds
  FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  WHERE c.conrelid = 'reference_codes'::regclass AND c.conname = 'reference_codes_kind_check';
  kinds := array(SELECT DISTINCT unnest(kinds || ARRAY['downtime_reason', 'waste_reason']));
  ALTER TABLE reference_codes DROP CONSTRAINT reference_codes_kind_check;
  EXECUTE format(
    'ALTER TABLE reference_codes ADD CONSTRAINT reference_codes_kind_check CHECK (kind = ANY (%L::text[]))',
    kinds
  );
END $$;

-- The owner's lists, verbatim (P4). Staff can add, rename or retire codes on Setup > Codes.
INSERT INTO reference_codes (kind, code, description, sort_order) VALUES
  ('downtime_reason', 'FORKLIFT', 'Waiting for forklift', 1),
  ('downtime_reason', 'MACHINE', 'Machine issues', 2),
  ('downtime_reason', 'OTHER', 'Other', 3),
  ('waste_reason', 'SUPPLIER', 'Damaged by supplier', 1),
  ('waste_reason', 'RL', 'Damaged by R&L', 2),
  ('waste_reason', 'SETUP', 'Set-up', 3),
  ('waste_reason', 'OTHER', 'Other', 4)
ON CONFLICT (kind, code) DO NOTHING;

-- Why the machine stood and why sheets were scrapped. `reason_code` stays for bookings made
-- before this (one shared stock-adjustment reason list).
ALTER TABLE production_bookings
  ADD COLUMN downtime_reason_code text,
  ADD COLUMN downtime_reason_k text GENERATED ALWAYS AS ('downtime_reason') STORED,
  ADD COLUMN waste_reason_code text,
  ADD COLUMN waste_reason_k text GENERATED ALWAYS AS ('waste_reason') STORED,
  ADD FOREIGN KEY (downtime_reason_k, downtime_reason_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (waste_reason_k, waste_reason_code) REFERENCES reference_codes (kind, code);

-- Every new booking names its operator (P5); a correction carries the original's. NOT VALID:
-- bookings made before the rule keep their empty operator.
ALTER TABLE production_bookings
  ADD CONSTRAINT production_bookings_operator_check
  CHECK (operator_code IS NOT NULL OR corrects_id IS NOT NULL) NOT VALID;

-- Damaged and short sheets found when board is issued, and whether the board issued stands
-- in for the spec's (P7). Stock moves by `quantity` only; damaged and short are on record for
-- supplier claims and waste.
ALTER TABLE material_issues
  ADD COLUMN damaged_qty numeric(14, 2) NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  ADD COLUMN short_qty numeric(14, 2) NOT NULL DEFAULT 0 CHECK (short_qty >= 0),
  ADD COLUMN notes text NOT NULL DEFAULT '',
  ADD COLUMN substitute boolean NOT NULL DEFAULT false;

-- Finished stock left on a job when it is completed with its order line closed (P11): written
-- off to waste, its cost charged to the order, or released to free stock.
CREATE TABLE job_leftovers (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no        integer NOT NULL REFERENCES works_orders (wo_no),
  pallet_id    integer NOT NULL REFERENCES pallets (id),
  part_id      integer NOT NULL REFERENCES parts (id),
  quantity     numeric(14, 2) NOT NULL CHECK (quantity > 0),
  unit_cost    numeric(14, 4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  disposition  text NOT NULL CHECK (disposition IN ('waste', 'stock')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   text REFERENCES auth_user (id)
);
CREATE INDEX job_leftovers_wo_idx ON job_leftovers (wo_no);
