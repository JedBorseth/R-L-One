-- Tape, wrap and labels are bought by the case or the roll: units every install needs, where the
-- code table has no code of its own for them yet.
INSERT INTO reference_codes (kind, code, description, attributes, sort_order)
SELECT 'unit', v.code, v.description, '{"unitType":"quantity","perValue":1}', 1
FROM (VALUES ('CAS', 'Case'), ('ROL', 'Roll')) v (code, description)
WHERE NOT EXISTS (
  SELECT 1 FROM reference_codes r
  WHERE r.kind = 'unit' AND (r.code = v.code OR lower(r.description) = lower(v.description))
);
