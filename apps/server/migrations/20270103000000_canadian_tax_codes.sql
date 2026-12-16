-- The sales tax codes accounting uses (2026 rates), each listing the taxes it is made of so an
-- invoice prints GST, PST, HST and QST on lines of their own. A code that is already there
-- keeps its description when staff named it and any registration numbers it carries; its rate
-- and parts are set to these. Rates change on Setup > Codes: an invoice line keeps the rate it
-- was charged at.
INSERT INTO reference_codes (kind, code, description, attributes, sort_order) VALUES
  ('tax_code', 'G', 'GST 5%',
    '{"ratePct": 5, "components": [{"name": "GST", "ratePct": 5}]}', 1),
  ('tax_code', 'P', 'PST 7%',
    '{"ratePct": 7, "components": [{"name": "PST", "ratePct": 7}]}', 2),
  ('tax_code', 'GP', 'GST 5% + PST 7%',
    '{"ratePct": 12, "components": [{"name": "GST", "ratePct": 5}, {"name": "PST", "ratePct": 7}]}', 3),
  ('tax_code', 'H', 'HST 13% ON',
    '{"ratePct": 13, "components": [{"name": "HST", "ratePct": 13}]}', 4),
  ('tax_code', 'GQ', 'GST 5% + QST 9.975%',
    '{"ratePct": 14.975, "components": [{"name": "GST", "ratePct": 5}, {"name": "QST", "ratePct": 9.975}]}', 5),
  ('tax_code', 'GPS', 'GST 5% + PST 6% SK',
    '{"ratePct": 11, "components": [{"name": "GST", "ratePct": 5}, {"name": "PST", "ratePct": 6}]}', 6),
  ('tax_code', 'GE', 'GST exempt',
    '{"ratePct": 0}', 7)
ON CONFLICT (kind, code) DO UPDATE SET
  description = CASE
    WHEN reference_codes.description IN ('', reference_codes.code) THEN EXCLUDED.description
    ELSE reference_codes.description
  END,
  attributes = (reference_codes.attributes - 'components') || EXCLUDED.attributes,
  active = true;
