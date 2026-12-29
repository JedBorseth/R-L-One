-- A price list holds a price per piece to 8 decimals: a price typed per 1,000 or for a lot is
-- divided down to it, and has to come back as typed on a repeat order. Four were too few for
-- $87.65 per 1,000 (0.08765 each), six for $1,000.00 for a lot of 7,500. What is copied from a
-- list widens with it: its history, and the prices a price increase changed (`price_on`
-- and undo compare those with the list's price as it stands).

ALTER TABLE customer_price_bands ALTER COLUMN price_each TYPE numeric(18, 8);
ALTER TABLE customer_price_history
  ALTER COLUMN old_price TYPE numeric(18, 8),
  ALTER COLUMN new_price TYPE numeric(18, 8);
ALTER TABLE price_increase_changes
  ALTER COLUMN old_price TYPE numeric(18, 8),
  ALTER COLUMN new_price TYPE numeric(18, 8);
