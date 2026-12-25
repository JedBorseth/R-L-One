-- A quote's size, so the search by size finds quotes as well as items (OrderlineBOX's
-- PCKe027 searches specs, and there a quote is a spec). Sixteenths of an inch, as on
-- spec_versions; what the quote's engine describes (inside dimensions), stored on every
-- save beside `description`. NULL when the quote has no size: a kit, a laminated sheet, or
-- nothing typed yet.
ALTER TABLE quotes
  ADD COLUMN length_16ths integer CHECK (length_16ths >= 0),
  ADD COLUMN width_16ths  integer CHECK (width_16ths >= 0),
  ADD COLUMN depth_16ths  integer CHECK (depth_16ths >= 0);

-- Quotes on file take the size typed on them. A sent, won or lost quote is never priced
-- again, so this is the only time theirs is set. Two kinds are close rather than exact. A
-- box typed by its outside size keeps that size: its inside size is two board thicknesses
-- smaller in length and width and up to six in depth, so a thick double-wall box can sit
-- outside a 1 inch search. A partition typed in millimetres is converted at 0.03937, the
-- rate table's factor unless it was changed. Saving a draft stores the engine's own answer.
UPDATE quotes q
SET length_16ths = s.l, width_16ths = s.w, depth_16ths = coalesce(s.d, 0)
FROM (
  SELECT id,
         CASE WHEN jsonb_typeof(l) = 'number' AND l::text::numeric BETWEEN 0 AND 100000
              THEN round(l::text::numeric * f * 16)::integer END AS l,
         CASE WHEN jsonb_typeof(w) = 'number' AND w::text::numeric BETWEEN 0 AND 100000
              THEN round(w::text::numeric * f * 16)::integer END AS w,
         CASE WHEN jsonb_typeof(d) = 'number' AND d::text::numeric BETWEEN 0 AND 100000
              THEN round(d::text::numeric * f * 16)::integer END AS d
  FROM (
    SELECT id,
           CASE
             WHEN quote_type IN ('slotted', 'pad', 'tray', 'wrap', 'specialty', 'diecut',
                                 'lamination')
               THEN inputs -> 'L'
             WHEN quote_type = 'custom' THEN inputs #> '{dims,L}'
             WHEN quote_type = 'partition' AND inputs -> 'metric' = 'true'::jsonb
               THEN inputs -> 'mmL'
             WHEN quote_type = 'partition' THEN inputs -> 'L'
             WHEN quote_type = 'sheeter' THEN inputs -> 'sheetL'
           END AS l,
           CASE
             WHEN quote_type IN ('slotted', 'pad', 'tray', 'wrap', 'specialty', 'diecut',
                                 'lamination')
               THEN inputs -> 'W'
             WHEN quote_type = 'custom' THEN inputs #> '{dims,W}'
             WHEN quote_type = 'partition' AND inputs -> 'metric' = 'true'::jsonb
               THEN inputs -> 'mmW'
             WHEN quote_type = 'partition' THEN inputs -> 'W'
             WHEN quote_type = 'sheeter' THEN inputs -> 'sheetW'
           END AS w,
           CASE
             -- Pads, flat die-cuts and manual blanks have no depth.
             WHEN quote_type IN ('slotted', 'pad', 'tray', 'wrap', 'specialty', 'diecut')
                  AND inputs ->> 'boxType' IN ('pad', 'diecut', 'manual')
               THEN NULL
             WHEN quote_type IN ('slotted', 'pad', 'tray', 'wrap', 'specialty', 'diecut',
                                 'lamination')
               THEN inputs -> 'D'
             WHEN quote_type = 'custom' THEN inputs #> '{dims,D}'
             WHEN quote_type = 'partition' AND inputs -> 'metric' = 'true'::jsonb
               THEN inputs -> 'mmH'
             WHEN quote_type = 'partition' THEN inputs -> 'H'
           END AS d,
           -- What turns the typed number into inches: a metric partition is in millimetres.
           CASE WHEN quote_type = 'partition' AND inputs -> 'metric' = 'true'::jsonb
                THEN 0.03937 ELSE 1 END AS f
    FROM quotes
  ) typed
) s
WHERE s.id = q.id AND s.l > 0 AND s.w > 0;

-- The search looks for each size within a tolerance, among quotes not yet made into items.
CREATE INDEX quotes_size_idx ON quotes (length_16ths, width_16ths, depth_16ths)
  WHERE spec_id IS NULL AND length_16ths IS NOT NULL;
