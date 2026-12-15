-- A purchase order can be delivered with no address printed (OrderlineBOX `podeladdress` B):
-- `blank` joins `company` and `customer`. Existing orders keep what they have.
ALTER TABLE purchase_orders DROP CONSTRAINT purchase_orders_deliver_to_check;
ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_deliver_to_check
  CHECK (deliver_to = ANY (ARRAY['company'::text, 'customer'::text, 'blank'::text]));
