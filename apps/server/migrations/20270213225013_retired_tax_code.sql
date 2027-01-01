-- A retired tax code still taxes the customers and addresses that have it (docs/departures.md, "Tax
-- codes come from a table by province"): say so, unless something worse is wrong with it.
--
-- `problem` as in 20270213022721_tax_code_problem.sql, and:
--   retired        the code is retired in Setup
CREATE OR REPLACE FUNCTION tax_code_problem(tax_code text, region text, country text,
                                            OUT problem text, OUT place_code text)
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN f.own_active IS FALSE
                AND coalesce(f.fit, '') NOT IN ('no_rate', 'wrong_tax') THEN 'retired'
              ELSE f.fit END,
         f.place_code
  FROM (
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
           END AS fit,
           j.place_code, j.own_active
    FROM (
      SELECT w.there, t.code AS place_code,
             o.active AS own_active,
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
  ) f
$$;
