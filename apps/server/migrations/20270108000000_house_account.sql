-- The house account: the customer that owns RL's own generic items (OrderlineBOX's STOCK
-- customer and its "stocked specs"). It is an ordinary customer row, so item numbers, joins
-- and reports keep working; its items are ordinary specs, and any customer can order them.
-- Their finished stock shows under Finish stock on the Stock screen, apart from customers'
-- own product. At most one customer is the house account.
ALTER TABLE customers ADD COLUMN house_account boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX customers_one_house_account ON customers (house_account)
  WHERE house_account;
