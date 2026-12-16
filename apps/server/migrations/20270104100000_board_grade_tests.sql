-- A board grade's strength: its edge crush test (ECT, lb/in) and its Mullen burst test (lb/in²,
-- the "200#" grades). Staff set them on Setup > Board grades, and every grade picker shows them.
ALTER TABLE materials
  ADD COLUMN ect integer CHECK (ect IS NULL OR ect BETWEEN 1 AND 200),
  ADD COLUMN burst_lbs integer CHECK (burst_lbs IS NULL OR burst_lbs BETWEEN 1 AND 2000);

-- Existing grades take their test from their name, as OrderlineBOX spells them: "ECT 32 B",
-- "32ECT C", "200# C", "275 LB C".
UPDATE materials
SET ect = substring(upper(grade) FROM '^\s*ECT\s*(\d{1,3})')::int
WHERE upper(grade) ~ '^\s*ECT\s*\d{1,3}(\D|$)'
  AND substring(upper(grade) FROM '^\s*ECT\s*(\d{1,3})')::int BETWEEN 1 AND 200;

UPDATE materials
SET ect = substring(upper(grade) FROM '^\s*(\d{1,3})\s*ECT')::int
WHERE ect IS NULL AND upper(grade) ~ '^\s*\d{1,3}\s*ECT'
  AND substring(upper(grade) FROM '^\s*(\d{1,3})\s*ECT')::int BETWEEN 1 AND 200;

UPDATE materials
SET burst_lbs = substring(upper(grade) FROM '^\s*(\d{2,4})\s*(?:#|LBS?\M)')::int
WHERE upper(grade) ~ '^\s*\d{2,4}\s*(#|LBS?\M)'
  AND substring(upper(grade) FROM '^\s*(\d{2,4})\s*(?:#|LBS?\M)')::int BETWEEN 1 AND 2000;
