-- Order desk checks (docs/sales.md, "Price disputes" and "Customer POs"): a price-dispute hold on
-- an order or an invoice, an invoice issued without the PO its customer requires, and the
-- customer's delivery reference on the invoice line. Nothing already here is held or waived.

-- On hold for a price dispute while `price_hold_at` is set: no invoice of the order (or the
-- invoice itself) is issued until it is cleared. History keeps who set and cleared it.
ALTER TABLE sales_orders
  ADD COLUMN price_hold_reason text NOT NULL DEFAULT '',
  ADD COLUMN price_hold_at timestamptz,
  ADD COLUMN price_hold_by text REFERENCES auth_user (id),
  ADD CHECK (price_hold_at IS NULL OR price_hold_reason <> '');
ALTER TABLE invoices
  ADD COLUMN price_hold_reason text NOT NULL DEFAULT '',
  ADD COLUMN price_hold_at timestamptz,
  ADD COLUMN price_hold_by text REFERENCES auth_user (id),
  ADD CHECK (price_hold_at IS NULL OR price_hold_reason <> ''),
  -- Issued without a PO although the customer asks for one on every order: why, when and by whom.
  ADD COLUMN po_waived_reason text NOT NULL DEFAULT '',
  ADD COLUMN po_waived_at timestamptz,
  ADD COLUMN po_waived_by text REFERENCES auth_user (id),
  ADD CHECK (po_waived_at IS NULL OR po_waived_reason <> '');

-- The order line's delivery reference (the customer's release) when the line was invoiced.
ALTER TABLE invoice_lines ADD COLUMN delivery_ref text NOT NULL DEFAULT '';

-- Finding a customer's other orders with the same PO.
CREATE INDEX sales_orders_customer_po_idx ON sales_orders (customer_code, lower(btrim(customer_po)))
  WHERE customer_po <> '';

-- The acknowledgement now prints each line's delivery reference and call-off schedule, so
-- changing either changes what it says. `concat_ws` leaves a NULL out, so an order with neither
-- keeps the fingerprint it was sent with; one that has them and had not changed since it was
-- sent takes the new fingerprint, so this does not mark it "changed since sent".
CREATE TEMPORARY TABLE ack_unchanged ON COMMIT DROP AS
  SELECT order_no FROM sales_orders
  WHERE ack_sent_at IS NOT NULL AND ack_sent_digest = order_ack_digest(order_no);

CREATE OR REPLACE FUNCTION order_ack_digest(p_order_no integer) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT md5(concat_ws('|',
    so.customer_po, coalesce(so.delivery_address_id::text, ''), so.special_instructions,
    (SELECT coalesce(string_agg(concat_ws(';', l.line_no, l.part_id, l.description, l.quantity,
                                          l.price, l.price_unit_code, l.due_on, l.customer_po,
                                          'pallet ' || l.pallet_price,
                                          'ref ' || nullif(l.delivery_ref, ''),
                                          'call-offs ' || (
                                            SELECT string_agg(concat_ws(',', c.seq, c.due_on,
                                                                        c.quantity, c.reference),
                                                              '+' ORDER BY c.seq)
                                            FROM sales_order_call_offs c
                                            WHERE c.sales_order_line_id = l.id)),
                                '/' ORDER BY l.line_no), '')
     FROM sales_order_lines l
     WHERE l.order_no = so.order_no AND l.status <> 'cancelled'),
    (SELECT coalesce(string_agg(concat_ws(';', ch.description, ch.value, ch.recurring),
                                '/' ORDER BY ch.id), '')
     FROM sales_order_charges ch
     WHERE ch.order_no = so.order_no)))
  FROM sales_orders so
  WHERE so.order_no = p_order_no
$$;

UPDATE sales_orders SET ack_sent_digest = order_ack_digest(order_no)
WHERE order_no IN (SELECT order_no FROM ack_unchanged)
  AND ack_sent_digest <> order_ack_digest(order_no);
