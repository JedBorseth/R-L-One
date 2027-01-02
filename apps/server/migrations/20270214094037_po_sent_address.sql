-- The customer's address a purchase order was sent with (a `PrintedAddress`, without the phone
-- number and contact the supplier is never given), so one whose order has moved since says so.
-- Kept apart from `digest`, which would turn every PO already sent into a changed one. Empty for
-- a PO that does not deliver to the customer, and for a send made before this.
ALTER TABLE purchase_order_sends ADD COLUMN customer_delivery_address jsonb;
