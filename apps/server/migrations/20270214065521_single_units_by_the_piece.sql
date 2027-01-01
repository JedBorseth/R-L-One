-- A sale is per a number of pieces (docs/sales.md, "How a line is priced"), and a unit that covers
-- one of something else (a case, a roll, a litre, a metre, and SM, a square metre) no longer
-- counts as one of those, though the unit table calls it a quantity. Items, order lines and invoice
-- lines that carry one were valued at quantity x price, as EAC is: they take EAC. No quantity,
-- price, goods value or total changes, and they read and print "each" as before. The migration
-- piece_price_units did the same for the units the table calls an area, a weight or a pallet.
--
-- An acknowledgement's fingerprint has the unit in it: those sent and not changed since stay so.
CREATE TEMP TABLE ack_unchanged ON COMMIT DROP AS
SELECT so.order_no FROM sales_orders so
WHERE so.ack_sent_digest = order_ack_digest(so.order_no)
  AND EXISTS (SELECT 1 FROM sales_order_lines l
              JOIN reference_codes u ON u.kind = 'unit' AND u.code = l.price_unit_code
              WHERE l.order_no = so.order_no AND u.code NOT IN ('EAC', 'EA', 'PC', 'PCS')
                AND (u.attributes->>'perValue')::numeric = 1);

WITH units AS (
  SELECT code FROM reference_codes
  WHERE kind = 'unit' AND code NOT IN ('EAC', 'EA', 'PC', 'PCS')
    AND (attributes->>'perValue')::numeric = 1
), items AS (
  UPDATE spec_versions v SET price_unit_code = 'EAC' FROM units u
  WHERE v.price_unit_code = u.code
), orders AS (
  UPDATE sales_order_lines l SET price_unit_code = 'EAC' FROM units u
  WHERE l.price_unit_code = u.code
)
UPDATE invoice_lines l SET price_unit_code = 'EAC' FROM units u
WHERE l.price_unit_code = u.code;

UPDATE sales_orders SET ack_sent_digest = order_ack_digest(order_no)
WHERE order_no IN (SELECT order_no FROM ack_unchanged);
