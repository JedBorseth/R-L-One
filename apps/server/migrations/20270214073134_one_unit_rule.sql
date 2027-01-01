-- One rule for what a price per a unit covers. Everything that prices by a unit divided by the unit
-- table's perValue whatever the unit measures, and the table has a tonne as 1,000 (kg) and MSF as
-- 1,000 (ft²). A quantity is counted in its own unit, though: 5 TNE at $900 is $4,500, and came to
-- $4.50 on a purchase order, as freight priced per tonne did on a shipment. Only a unit that counts
-- pieces (per hundred, per thousand, a lot) covers more than one. `priceUnitOf` in
-- packages/domain/src/PriceUnit.ts is the same rule for the screens.
--
-- No stored row changes. Items, order lines and invoice lines carry piece units only
-- (20270210033121_piece_price_units), so theirs are worth what they were. Purchase order lines
-- already priced per TNE or per MSF show their full value from here on; what was received and
-- invoiced from them keeps the cost it was booked at.

-- How many of what a line counts one price covers: 0 for a lot, 1 for a unit not on file.
CREATE FUNCTION unit_per(unit_code text) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce((
    SELECT CASE WHEN attributes->>'unitType' IN ('measure', 'weight', 'volume', 'pallet')
                     AND (attributes->>'perValue')::numeric <> 0 THEN 1
                ELSE (attributes->>'perValue')::numeric END
    FROM reference_codes WHERE kind = 'unit' AND code = unit_code), 1)
$$;

CREATE OR REPLACE FUNCTION priced_value(quantity numeric, price numeric, unit_code text) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN u.per = 0 THEN price ELSE quantity / u.per * price END
  FROM (SELECT unit_per(unit_code) AS per) u
$$;
