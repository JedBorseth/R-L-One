-- Whether a tax code fits the province or country it is charged in (docs/departures.md, "Tax
-- codes come from a table by province"). It changes no code: the customer page, orders, invoices
-- and the customer list say what is found.
--
-- `problem`, or null when there is nothing to look at:
--   no_code        there is no tax code
--   no_rate        the code has no rate, so nothing can be issued at it
--   wrong_tax      Setup's code for the place charges a different tax
--   no_place_code  Setup has no code for the place, so nothing says what is right there
--   no_pst         only the place's PST is left off: right for a PST-exempt customer
-- `place_code` is the code Setup has for the place. A place that cannot be told is not judged,
-- nor is a 0% code in Canada: an exemption goes with the customer.
CREATE FUNCTION tax_code_problem(tax_code text, region text, country text,
                                 OUT problem text, OUT place_code text)
LANGUAGE sql STABLE AS $$
  SELECT CASE
           WHEN $1 IS NULL THEN 'no_code'
           WHEN j.own_rate IS NULL THEN 'no_rate'
           WHEN j.there IS NULL OR $1 = j.place_code THEN NULL
           WHEN j.own_rate = 0 AND j.there LIKE 'CA-%' THEN NULL
           WHEN j.place_code IS NULL THEN 'no_place_code'
           WHEN j.place_rate IS NULL OR j.place_rate = j.own_rate THEN NULL
           WHEN jsonb_array_length(j.own_parts) > 0
             AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(j.own_parts) o
               WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.place_parts) p
                                 WHERE p->>'name' = o->>'name' AND p->>'ratePct' = o->>'ratePct'))
             AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(j.place_parts) p
               WHERE upper(p->>'name') <> 'PST'
                 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.own_parts) o
                                 WHERE o->>'name' = p->>'name')) THEN 'no_pst'
           ELSE 'wrong_tax'
         END,
         j.place_code
  FROM (
    SELECT w.there, t.code AS place_code,
           (o.attributes->>'ratePct')::numeric AS own_rate,
           (t.attributes->>'ratePct')::numeric AS place_rate,
           coalesce(o.attributes->'components', '[]'::jsonb) AS own_parts,
           coalesce(t.attributes->'components', '[]'::jsonb) AS place_parts
    FROM (SELECT tax_place($2, $3) AS there) w
    LEFT JOIN reference_codes o ON o.kind = 'tax_code' AND o.code = $1
    LEFT JOIN province_tax_codes p
      ON p.place = CASE WHEN w.there LIKE 'CA-%' THEN substr(w.there, 4)
                        WHEN w.there LIKE 'US%' THEN 'US'
                        WHEN w.there IS NOT NULL THEN 'OTHER' END
    LEFT JOIN reference_codes t ON t.kind = 'tax_code' AND t.code = p.tax_code AND t.active
  ) j
$$;
