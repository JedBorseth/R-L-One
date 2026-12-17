-- Ink colours on quotes: which colours a quote prints, by name (docs/quoting.md, "Ink colours").

-- The inks kept in bulk, suggested while naming a quote's colours, are a code table staff keep
-- on Setup > Codes. It starts empty: which inks are stocked is for staff to say. The kind list
-- is rebuilt from the constraint as it stands (as 20261222000000_supplier_details.sql does).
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
      || ARRAY['ink']
    ) AS k
    WHERE k <> ''
  );
  ALTER TABLE reference_codes DROP CONSTRAINT reference_codes_kind_check;
  EXECUTE format(
    'ALTER TABLE reference_codes ADD CONSTRAINT reference_codes_kind_check CHECK (kind = ANY (%L::text[]))',
    kinds
  );
END $$;

-- A quote prints up to 6 colours but an item held 5, so converting dropped the last one.
ALTER TABLE spec_versions
  DROP CONSTRAINT spec_versions_colours_check,
  ADD CONSTRAINT spec_versions_colours_check CHECK (cardinality(colours) <= 6);
