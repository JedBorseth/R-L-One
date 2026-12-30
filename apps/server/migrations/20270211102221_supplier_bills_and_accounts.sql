-- Bookkeeping data accounting needs on supplier bills and invoice lines
-- (docs/finance.md, "Supplier invoices" and "Which account a line gets").
--
-- Existing rows: every supplier starts with blank payment terms, so no due date changes; the
-- new map is empty, so every invoice line keeps going to the default income account until
-- accounting fills it in; past period ends show 0 for the two new counts. Nothing already on an
-- invoice changes.

-- Terms as the supplier states them ("Net 30"), which fill a supplier invoice's due date.
ALTER TABLE suppliers ADD COLUMN payment_terms text NOT NULL DEFAULT '';

-- The bills due by a day (Supplier invoices > Due by).
CREATE INDEX purchase_invoices_due_idx ON purchase_invoices (due_date) WHERE due_date IS NOT NULL;

-- Which income account an invoice line is charged to when nobody chose one: by the style of
-- the item it bills, or by what the line is. No row = the default income account.
CREATE TABLE income_account_rules (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  applies_to        text NOT NULL
                      CHECK (applies_to IN ('style', 'noStyle', 'pallets', 'orderCharge', 'freight')),
  -- The style number, whatever its flute; blank unless applies_to is 'style'.
  style_no          text NOT NULL DEFAULT '',
  income_account    text NOT NULL,
  income_account_k  text GENERATED ALWAYS AS ('income_account') STORED,
  updated_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (applies_to, style_no),
  CHECK ((applies_to = 'style') = (style_no <> '')),
  FOREIGN KEY (income_account_k, income_account) REFERENCES reference_codes (kind, code)
);

-- What else a period end left behind, beside the invoices not posted.
ALTER TABLE accounting_period_closes
  ADD COLUMN pending_count integer NOT NULL DEFAULT 0,
  ADD COLUMN supplier_unposted_count integer NOT NULL DEFAULT 0;

-- Supplier charges: what a supplier bills beside goods (freight, a tariff, a setup), each with
-- the expense account it is keyed to. A code table accounting keeps on Setup > Codes. The kind
-- list is rebuilt from the constraint as it stands (as 20270116200000 does).
DO $$
DECLARE
  def text;
  kinds text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conrelid = 'reference_codes'::regclass AND c.conname = 'reference_codes_kind_check';
  kinds := array(
    SELECT DISTINCT k FROM unnest(
      string_to_array(coalesce((regexp_match(def, '''\{([^}]*)\}'''))[1], ''), ',')
      || array(SELECT m[1] FROM regexp_matches(def, '''([a-z_]+)''::text', 'g') m)
      || ARRAY['supplier_charge']
    ) AS k
    WHERE k <> ''
  );
  ALTER TABLE reference_codes DROP CONSTRAINT reference_codes_kind_check;
  EXECUTE format(
    'ALTER TABLE reference_codes ADD CONSTRAINT reference_codes_kind_check CHECK (kind = ANY (%L::text[]))',
    kinds
  );
END $$;

SELECT track_live_changes();
