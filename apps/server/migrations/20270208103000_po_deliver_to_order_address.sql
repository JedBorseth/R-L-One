-- A purchase order delivered to the customer goes where its sales order goes. An order with
-- no delivery address of its own goes to the account's address, which has no
-- delivery_addresses row, so such a PO is allowed when it names its sales order. The rule is
-- only loosened: every existing row already passes, and none is changed.
ALTER TABLE purchase_orders DROP CONSTRAINT purchase_orders_check;
ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_customer_delivery_check
  CHECK (deliver_to <> 'customer'
         OR customer_delivery_address_id IS NOT NULL
         OR sales_order_no IS NOT NULL);
