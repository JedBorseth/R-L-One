-- Charge items and income accounts (docs/finance.md, "Income accounts and charge items").
--
-- Income accounts are a code table accounting keeps on Setup > Codes: each code is an account
-- as accounting keys it into QuickBooks. One active account at most is the default, which goods
-- lines (and any line with no account of its own) are charged to. Charge types (the existing
-- `charge_type` codes) become charge items: each may name its income account, price, unit and
-- tax code, and fills a manual invoice line when picked. Both start empty of real accounts:
-- which accounts exist is for accounting to say.

-- The kind list is rebuilt from the constraint as it stands (as 20261222000000_supplier_details.sql does).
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
      || ARRAY['income_account']
    ) AS k
    WHERE k <> ''
  );
  ALTER TABLE reference_codes DROP CONSTRAINT reference_codes_kind_check;
  EXECUTE format(
    'ALTER TABLE reference_codes ADD CONSTRAINT reference_codes_kind_check CHECK (kind = ANY (%L::text[]))',
    kinds
  );
END $$;

-- One default income account, as for warehouses and cost centres.
DROP INDEX reference_codes_one_default_idx;
CREATE UNIQUE INDEX reference_codes_one_default_idx ON reference_codes (kind)
  WHERE kind IN ('warehouse', 'cost_centre', 'income_account')
    AND attributes @> '{"isDefault": true}';

-- The account each invoice line is charged to. Lines raised before there were accounts have
-- none; accounting keys those as they always have.
ALTER TABLE invoice_lines
  ADD COLUMN income_account text,
  ADD COLUMN income_account_k text GENERATED ALWAYS AS ('income_account') STORED,
  ADD FOREIGN KEY (income_account_k, income_account) REFERENCES reference_codes (kind, code);

CREATE INDEX invoice_lines_income_account_idx ON invoice_lines (income_account)
  WHERE income_account IS NOT NULL;
