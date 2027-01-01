-- A purchase order line counts goods in its own unit: 5 TNE at $900 is $4,500. priced_value divided
-- by the unit table's perValue whatever the unit measures, and the table has a tonne as 1,000 (kg)
-- and MSF as 1,000 (ft²), so such a line came to a thousandth of its worth. Only a unit that counts
-- pieces (per hundred, per thousand, a lot) covers more than one of what is ordered. Sales price by
-- the same rule (packages/domain/src/PriceUnit.ts); priced_value stays for their piece units.
--
-- No stored row changes. Purchase order lines already priced per TNE or per MSF show their full
-- value from here on; what was received and invoiced keeps the cost it was booked at.

-- How many of what a purchase order line counts one price covers: 0 for a lot, 1 if not known.
CREATE FUNCTION purchase_unit_per(unit_code text) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce((
    SELECT CASE WHEN attributes->>'unitType' IN ('measure', 'weight', 'volume', 'pallet') THEN 1
                ELSE (attributes->>'perValue')::numeric END
    FROM reference_codes WHERE kind = 'unit' AND code = unit_code), 1)
$$;

-- What a quantity bought at a price per its unit comes to.
CREATE FUNCTION purchase_value(quantity numeric, price numeric, unit_code text) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN u.per = 0 THEN price ELSE quantity / u.per * price END
  FROM (SELECT purchase_unit_per(unit_code) AS per) u
$$;

-- As before, by the rule above.
CREATE OR REPLACE FUNCTION purchase_line_value(l purchase_order_lines) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT round(
    (CASE WHEN l.price_basis = 'per_msf' THEN l.quantity * l.sheet_ft2 / 1000 * l.price
          WHEN l.price_basis = 'per_ton' THEN l.quantity / 2000 * l.price
          ELSE purchase_value(l.quantity, l.price, l.unit_code) END)
    * (1 - l.discount_pct / 100), 2)
$$;
