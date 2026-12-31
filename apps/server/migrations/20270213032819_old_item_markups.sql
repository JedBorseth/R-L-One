-- The old system's markup field holds three digits, so an item priced at 1,269% over cost came over
-- as 269%. Its cost and price came over whole: work the markup out from them where it is short by
-- whole thousands (give or take the rounding of the price and the markup). Prices don't change, and
-- a markup typed in RL One is never this far from its price.
UPDATE spec_qty_breaks b
SET markup_pct = r.markup
FROM (
  SELECT spec_version_id, seq,
         round((price_each / (total_cost_per_1000 / 1000) - 1) * 100, 2) AS markup
  FROM spec_qty_breaks
  WHERE markup_pct IS NOT NULL AND price_each IS NOT NULL AND total_cost_per_1000 > 0
) r
WHERE r.spec_version_id = b.spec_version_id AND r.seq = b.seq
  AND r.markup - b.markup_pct >= 970 AND r.markup <= 999999.99
  AND abs((r.markup - b.markup_pct) - round((r.markup - b.markup_pct) / 1000) * 1000) <= 30;
