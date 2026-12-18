-- The standard pallet charge (Trello card 57; docs/quoting.md, "The pallet charge"): a 40 × 48
-- pallet at $12, which every new quote starts with until staff change it.
--
-- The pallet a quote's price is for ("40 × 48"), printed beside the price. Blank says nothing,
-- so every quote already here prints as it did; its price is not touched.
ALTER TABLE quotes ADD COLUMN pallet_size text NOT NULL DEFAULT '' CHECK (length(pallet_size) <= 40);

-- The stored default pallet price: where nobody typed an amount, it becomes the standard 40 × 48
-- at $12, so new quotes charge it. A price someone typed stays; so does a size. Settings that
-- never stored a list take the engine's default, which is the same standard.
UPDATE quoting_settings
SET value = jsonb_set(
  value,
  '{palletPrices}',
  (SELECT jsonb_agg(
            CASE
              WHEN (o ->> 'isDefault')::boolean AND jsonb_typeof(o -> 'price') IS DISTINCT FROM 'number'
                THEN o || jsonb_build_object(
                  'price', 12,
                  'size', coalesce(nullif(btrim(o ->> 'size'), ''), '40 × 48'))
              ELSE o
            END
            ORDER BY i)
   FROM jsonb_array_elements(value -> 'palletPrices') WITH ORDINALITY AS t(o, i)))
WHERE jsonb_typeof(value -> 'palletPrices') = 'array'
  AND jsonb_array_length(value -> 'palletPrices') > 0;
