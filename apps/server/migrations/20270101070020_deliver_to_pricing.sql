-- Deliver-to prices set against cost (OrderlineBOX PCKt015a from PCKt001dd): approving a
-- deliver-to list's prices records the cost per piece each band was set against, from the
-- item's costed quantity breaks, and who approved them. A later change to a band clears its
-- cost and the list's approval; a recost keeps each band's markup over that cost.
ALTER TABLE customer_price_bands
  ADD COLUMN approved_cost_each numeric(14, 6) CHECK (approved_cost_each >= 0);

ALTER TABLE customer_prices
  ADD COLUMN prices_approved_at timestamptz,
  ADD COLUMN prices_approved_by text REFERENCES auth_user (id);
