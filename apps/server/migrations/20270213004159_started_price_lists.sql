-- A price list an item's first order started holds what that one order paid, "from 0". It priced
-- every quantity that was not exactly a break, so 170 came out cheaper each than 200. Marked, it
-- no longer goes before the item's quantity breaks (OrderPricing.price); staff setting the list
-- makes it an agreed one again.

ALTER TABLE customer_prices ADD COLUMN started_by_order boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN customer_prices.started_by_order IS
  'Started by the item''s first order and not set by staff since: prices a line only when the item has no quantity break';

-- The lists there are now: started by a first order, and changed since by nothing but price
-- increases. One somebody has set, approved or given more bands stays as agreed.
UPDATE customer_prices cp SET started_by_order = true
WHERE cp.delivery_address_id IS NULL AND cp.prices_approved_at IS NULL
  AND EXISTS (SELECT 1 FROM customer_price_history h
              WHERE h.customer_price_id = cp.id AND h.reason = 'first order')
  AND NOT EXISTS (SELECT 1 FROM customer_price_history h
                  WHERE h.customer_price_id = cp.id AND h.reason <> 'first order'
                    AND h.reason NOT LIKE 'Price increase: %'
                    AND h.reason NOT LIKE 'Undo price increase: %')
  AND NOT EXISTS (SELECT 1 FROM customer_price_bands b
                  WHERE b.customer_price_id = cp.id AND b.from_qty <> 0);
