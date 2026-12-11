-- One rule for the value of a priced line (sales order, invoice, purchase order line).
--
-- OrderlineBOX marks a lot price with the magic per-value 99999; RL One stores 0. Phase 1
-- read that 0 two ways: a sales order line valued a lot price as a fixed sum, the invoice
-- raised by its despatch as quantity x price. Every valuation now calls this function.
-- See docs/orderline-departures.md ("Lot prices").
CREATE FUNCTION priced_value(quantity numeric, price numeric, unit_code text) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN u.per = 0 THEN price ELSE quantity / u.per * price END
  FROM (
    SELECT coalesce((SELECT (attributes->>'perValue')::numeric
                     FROM reference_codes WHERE kind = 'unit' AND code = unit_code), 1) AS per
  ) u
$$;
