-- Sales prices are per a number of pieces (docs/sales.md, "How a line is priced").
--
-- An item, order line or invoice line could carry a price unit that does not count pieces (MSF,
-- FT2, PAL, LB, ...), and its value was still quantity / the unit's perValue x price
-- (priced_value). Those rows take the piece unit of the same perValue: MSF becomes THO, the
-- others EAC. No quantity, price, goods value or total changes, and a line reads and prints as
-- it was valued ("per 1,000", "each" are worked out from perValue). A line someone priced per
-- MSF and was billed as pieces keeps what it was billed: correct it with an amendment or a
-- credit. From here on a typed price per area, weight or pallet is converted when it is saved.
WITH units AS (
  SELECT code, CASE (attributes->>'perValue')::numeric
                 WHEN 0 THEN 'LOT' WHEN 1 THEN 'EAC' WHEN 100 THEN 'HUN' WHEN 1000 THEN 'THO'
               END AS piece
  FROM reference_codes
  WHERE kind = 'unit'
    AND (code IN ('MSF', 'FT2', 'SQF', 'SQFT', 'M2', 'SQM', 'LB', 'LBS', 'KG', 'KGS', 'TON', 'TNE')
         OR attributes->>'unitType' IN ('measure', 'weight', 'volume', 'pallet', 'pcent'))
), pieces AS (
  SELECT u.code, u.piece FROM units u
  JOIN reference_codes r ON r.kind = 'unit' AND r.code = u.piece
), items AS (
  UPDATE spec_versions v SET price_unit_code = p.piece FROM pieces p
  WHERE v.price_unit_code = p.code
), orders AS (
  UPDATE sales_order_lines l SET price_unit_code = p.piece FROM pieces p
  WHERE l.price_unit_code = p.code
)
UPDATE invoice_lines l SET price_unit_code = p.piece FROM pieces p
WHERE l.price_unit_code = p.code;
