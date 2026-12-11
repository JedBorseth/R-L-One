-- Phase 1 foundation: shared code tables and gap-free document numbering.
--
-- Every small lookup list of OrderlineBOX (reps, units, tax codes, delivery codes, ...) lives
-- in one table keyed by (kind, code). Tables that point at a code carry a generated
-- `<column>_k` column holding the kind, so a real composite foreign key guards the value.

CREATE TABLE reference_codes (
  kind         text NOT NULL CHECK (kind IN (
                 'rep', 'sales_coordinator', 'area', 'classification', 'market', 'sector',
                 'enquiry_source', 'lapsed_reason', 'lost_reason', 'outcome', 'delivery_code',
                 'zone', 'crm_task_type', 'unit', 'pallet_type', 'currency', 'tax_code',
                 'operation_code', 'cost_centre', 'outside_process', 'reason', 'operator',
                 'warehouse', 'location', 'standard_po_note', 'charge_type'
               )),
  code         text NOT NULL CHECK (code ~ '^[A-Za-z0-9 _./-]{1,20}$'),
  description  text NOT NULL DEFAULT '',
  -- Kind-specific values (unit per-value, tax rate, margin range, price/per, ...). The
  -- domain package defines one schema per kind.
  attributes   jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order   integer NOT NULL DEFAULT 0,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, code)
);

-- Codes every install needs. Business-specific lists (reps, tax codes, delivery codes,
-- machines, ...) are loaded by the data migration, not here.
INSERT INTO reference_codes (kind, code, description, attributes, sort_order) VALUES
  ('currency', 'CAD', 'Canadian dollar', '{}', 1),
  ('currency', 'USD', 'US dollar', '{}', 2),
  ('currency', 'EUR', 'Euro', '{}', 3),
  ('currency', 'GBP', 'Pound sterling', '{}', 4),
  ('unit', 'EAC', 'Each', '{"unitType":"quantity","perValue":1}', 1),
  ('unit', 'HUN', 'Per hundred', '{"unitType":"quantity","perValue":100}', 2),
  ('unit', 'THO', 'Per thousand', '{"unitType":"quantity","perValue":1000}', 3),
  ('unit', 'LOT', 'Lot', '{"unitType":"quantity","perValue":0}', 4),
  ('unit', 'MSF', 'Per 1000 ft²', '{"unitType":"measure","perValue":1000}', 5),
  ('unit', 'FT2', 'Square foot', '{"unitType":"measure","perValue":1}', 6),
  ('unit', 'PAL', 'Pallet', '{"unitType":"pallet","perValue":1}', 7),
  ('operation_code', 'ISM', 'Issue material', '{"pseudo":true}', 1),
  ('operation_code', 'BTS', 'Book to stock', '{"pseudo":true}', 99),
  ('location', 'WHSE', 'Main warehouse', '{}', 1);

-- Document numbers (spec 200xxx, sales order 300xxx, invoices 500xxx, ...). `next_number`
-- locks the row until the caller's transaction ends, so numbers are gap-free and never
-- reused: call it inside the transaction that writes the document.
CREATE TABLE number_sequences (
  name        text PRIMARY KEY,
  next_value  integer NOT NULL CHECK (next_value > 0)
);

INSERT INTO number_sequences (name, next_value) VALUES
  ('spec', 200000),
  ('sales_order', 300000),
  ('po_bought_in', 40000),
  ('po_sundry', 50000),
  ('po_board', 70000),
  ('grn', 1),
  -- A despatch note and the invoice it raises share one number.
  ('despatch', 500000),
  ('manual_invoice', 700000),
  ('credit_note', 900000);

CREATE FUNCTION next_number(sequence_name text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  value integer;
BEGIN
  UPDATE number_sequences SET next_value = next_value + 1
  WHERE name = sequence_name
  RETURNING next_value - 1 INTO value;
  IF value IS NULL THEN
    RAISE EXCEPTION 'unknown number sequence %', sequence_name;
  END IF;
  RETURN value;
END;
$$;
