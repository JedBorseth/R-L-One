-- Supplier details (POPm004): a buyer per supplier, the home/import flag, a default nominal
-- code, and on contacts a fax, a 6-character contact code and one main contact.

-- Buyers are a reference code list (OrderlineBOX's buyer table, checked by ValidateBuyer),
-- kept on Setup > Codes. Existing suppliers start with no buyer.
-- The kind constraint reads either ARRAY['a'::text, ...] or '{a,b}'::text[], depending on how
-- it was last written: take the kinds from whichever form it has and add 'buyer'.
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
      || ARRAY['buyer']
    ) AS k
    WHERE k <> ''
  );
  ALTER TABLE reference_codes DROP CONSTRAINT reference_codes_kind_check;
  EXECUTE format(
    'ALTER TABLE reference_codes ADD CONSTRAINT reference_codes_kind_check CHECK (kind = ANY (%L::text[]))',
    kinds
  );
END $$;

ALTER TABLE suppliers
  ADD COLUMN buyer_code text,
  ADD COLUMN buyer_k text GENERATED ALWAYS AS ('buyer') STORED,
  -- OrderlineBOX `homeimp` (H/I). Every existing supplier is home until someone says otherwise.
  ADD COLUMN home_import text NOT NULL DEFAULT 'home' CHECK (home_import IN ('home', 'import')),
  -- OrderlineBOX `defnom`: free text, as nominal codes live in QuickBooks, not here.
  ADD COLUMN default_nominal text NOT NULL DEFAULT '',
  ADD FOREIGN KEY (buyer_k, buyer_code) REFERENCES reference_codes (kind, code);

CREATE INDEX suppliers_buyer_idx ON suppliers (buyer_code) WHERE buyer_code IS NOT NULL;

ALTER TABLE supplier_contacts
  ADD COLUMN fax text NOT NULL DEFAULT '',
  ADD COLUMN contact_code text NOT NULL DEFAULT '' CHECK (char_length(contact_code) <= 6),
  ADD COLUMN is_main boolean NOT NULL DEFAULT false;

-- At most one main contact per supplier.
CREATE UNIQUE INDEX supplier_contacts_one_main_idx ON supplier_contacts (supplier_code) WHERE is_main;
