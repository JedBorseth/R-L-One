-- OrderlineBOX's numeric tax codes, which imported customers still carry, become the letter
-- codes accounting uses (docs/orderline-departures.md). On a database without them (local,
-- CI, staging) only the Z code is added.

-- Zero-rated export, for customers outside Canada. A Z that is already there keeps its
-- description when staff named it, and its rate when it has one.
INSERT INTO reference_codes (kind, code, description, attributes, sort_order) VALUES
  ('tax_code', 'Z', 'Zero-rated export', '{"ratePct": 0}', 8)
ON CONFLICT (kind, code) DO UPDATE SET
  description = CASE
    WHEN reference_codes.description IN ('', reference_codes.code) THEN EXCLUDED.description
    ELSE reference_codes.description
  END,
  attributes = CASE
    WHEN reference_codes.attributes ? 'ratePct' THEN reference_codes.attributes
    ELSE (reference_codes.attributes - 'components') || EXCLUDED.attributes
  END,
  active = true;

-- The old codes get the rates OrderlineBOX charged under them, so a pending line raised under
-- one can still be issued. They stay retired, and a code accounting has already given a rate
-- is left as it is. Code 3 has no known rate: accounting decides it on Setup > Codes.
UPDATE reference_codes AS r SET
  description = v.description,
  attributes = r.attributes || v.attributes::jsonb
FROM (VALUES
  ('1', 'GST 5% (OrderlineBOX 1)', '{"ratePct": 5, "components": [{"name": "GST", "ratePct": 5}]}'),
  ('4', 'Zero-rated export (OrderlineBOX 4)', '{"ratePct": 0}'),
  ('5', 'GST exempt (OrderlineBOX 5)', '{"ratePct": 0}')
) AS v (code, description, attributes)
WHERE r.kind = 'tax_code' AND r.code = v.code AND NOT (r.attributes ? 'ratePct');

-- Customers and delivery addresses move to the letter codes. Invoice lines keep the code and
-- rate they were raised under.
UPDATE customers AS c SET tax_code = m.to_code
FROM (VALUES ('1', 'G'), ('4', 'Z'), ('5', 'GE')) AS m (from_code, to_code)
WHERE c.tax_code = m.from_code
  AND EXISTS (SELECT 1 FROM reference_codes r WHERE r.kind = 'tax_code' AND r.code = m.to_code);

UPDATE delivery_addresses AS d SET tax_code = m.to_code
FROM (VALUES ('1', 'G'), ('4', 'Z'), ('5', 'GE')) AS m (from_code, to_code)
WHERE d.tax_code = m.from_code
  AND EXISTS (SELECT 1 FROM reference_codes r WHERE r.kind = 'tax_code' AND r.code = m.to_code);
