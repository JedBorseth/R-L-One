-- Tax by province (docs/departures.md, "Tax codes come from a table by province"): the tax code
-- goods delivered to each province take, on Setup > Tax by province.
CREATE TABLE province_tax_codes (
  -- A Canadian province or territory; 'US' for every state; 'OTHER' for every other country.
  place      text PRIMARY KEY CHECK (place IN ('AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON',
                                               'PE', 'QC', 'SK', 'YT', 'US', 'OTHER')),
  -- Null: nobody has said, so goods sent there take the customer's code with a warning.
  tax_code   text,
  tax_k      text GENERATED ALWAYS AS ('tax_code') STORED,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  FOREIGN KEY (tax_k, tax_code) REFERENCES reference_codes (kind, code)
);

-- The codes accounting has. New Brunswick, Newfoundland and Labrador, Nova Scotia and Prince
-- Edward Island (15% HST) have none, so they stay blank, as does a code not on file.
INSERT INTO province_tax_codes (place, tax_code)
SELECT p.place, r.code
FROM (VALUES ('BC', 'GP'), ('ON', 'H'), ('QC', 'GQ'), ('SK', 'GPS'),
             ('AB', 'G'), ('MB', 'G'), ('YT', 'G'), ('NT', 'G'), ('NU', 'G'),
             ('NB', NULL), ('NL', NULL), ('NS', NULL), ('PE', NULL),
             ('US', 'GE'), ('OTHER', 'GE')) AS p (place, code)
LEFT JOIN reference_codes r ON r.kind = 'tax_code' AND r.code = p.code AND r.active;

-- Where an address is, for tax: 'CA-ON', 'US-WA', 'MX'; 'US' for a US address with no state;
-- null when it cannot be told. As `placeOf` in packages/domain/src/Province.ts: a province or
-- state decides between Canada and the US, since addresses start out Canadian.
CREATE FUNCTION tax_place(region text, country text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN country NOT IN ('', 'CA', 'US') THEN country
    WHEN region IN ('AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT')
      THEN 'CA-' || region
    WHEN region IN ('AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL',
                    'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT',
                    'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
                    'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC')
      THEN 'US-' || region
    WHEN country = 'US' THEN 'US'
  END
$$;

-- The tax code goods a customer has delivered somewhere take, when the address has none of its
-- own, and why ('basis'):
--   customer  the customer's: the same province as it is billed in, or one of the two unknown
--   exempt    the customer's 0% code, which goes with it anywhere in its own country
--   province  the code Setup has for the place
--   none      Setup has none (or a retired one): the customer's, to be checked
CREATE FUNCTION tax_for_place(for_customer text, region text, country text,
                              OUT code text, OUT basis text)
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN d.basis = 'province' THEN d.place_code ELSE d.own END, d.basis
  FROM (
    SELECT c.tax_code AS own, t.code AS place_code,
           CASE
             WHEN w.here IS NULL OR w.there IS NULL OR w.here = w.there
               OR (w.there = 'US' AND w.here LIKE 'US-%') OR (w.here = 'US' AND w.there LIKE 'US-%')
               THEN 'customer'
             WHEN split_part(w.here, '-', 1) = split_part(w.there, '-', 1)
               AND (o.attributes->>'ratePct')::numeric = 0 THEN 'exempt'
             WHEN t.code IS NOT NULL THEN 'province'
             ELSE 'none'
           END AS basis
    FROM customers c
    CROSS JOIN LATERAL (SELECT tax_place(c.region, c.country) AS here,
                               tax_place($2, $3) AS there) w
    LEFT JOIN reference_codes o ON o.kind = 'tax_code' AND o.code = c.tax_code
    LEFT JOIN province_tax_codes p
      ON p.place = CASE WHEN w.there LIKE 'CA-%' THEN substr(w.there, 4)
                        WHEN w.there LIKE 'US%' THEN 'US' ELSE 'OTHER' END
    LEFT JOIN reference_codes t ON t.kind = 'tax_code' AND t.code = p.tax_code AND t.active
    WHERE c.code = $1
  ) d
$$;

-- The tax code goods going to a delivery address take: its own, else the one for its place, else
-- the customer's. With no address they go to the customer's own.
CREATE FUNCTION ship_to_tax_code(for_customer text, address_id bigint) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN a.id IS NULL THEN c.tax_code
              ELSE coalesce(a.tax_code, (tax_for_place(c.code, a.region, a.country)).code) END
  FROM customers c
  LEFT JOIN delivery_addresses a ON a.id = $2
  WHERE c.code = $1
$$;

-- Setup > Tax by province shows its History (docs/change-history.md, "Setup screens").
INSERT INTO change_history_tables (table_name, label_column, skipped_columns)
VALUES ('province_tax_codes', 'place', '{place}');
SELECT track_change_history();

SELECT track_live_changes();
