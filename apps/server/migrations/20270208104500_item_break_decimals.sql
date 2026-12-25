-- An item's price breaks hold a price per piece, as a price list does
-- (20270208103100_price_list_decimals.sql): a price typed per 1,000 is divided down to it. Four
-- decimals kept $45.67 per 1,000 as $45.70. A recost's record copies the same prices.

ALTER TABLE spec_qty_breaks ALTER COLUMN price_each TYPE numeric(18, 8);
ALTER TABLE spec_recost_lines
  ALTER COLUMN old_price_each TYPE numeric(18, 8),
  ALTER COLUMN new_price_each TYPE numeric(18, 8);
