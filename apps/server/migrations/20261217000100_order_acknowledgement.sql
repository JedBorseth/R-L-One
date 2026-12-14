-- The order acknowledgement (docs/orderline-departures.md, "Acknowledgements are marked sent,
-- not printed"): when it was last marked sent to the customer, and by whom. Null until then.
ALTER TABLE sales_orders
  ADD COLUMN ack_sent_at timestamptz,
  ADD COLUMN ack_sent_by text REFERENCES auth_user (id);
