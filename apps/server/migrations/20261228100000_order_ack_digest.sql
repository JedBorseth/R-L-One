-- What an order acknowledgement said when it was marked sent (docs/quote-to-invoice-gaps.md
-- 2.6), so the order book can show orders changed since: a fingerprint of everything the
-- acknowledgement prints that staff can change (the order's PO, delivery address and special
-- instructions, each line not cancelled, and the charges). `order_ack_digest` works it out
-- now; `ack_sent_digest` keeps the one sent.
CREATE FUNCTION order_ack_digest(p_order_no integer) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT md5(concat_ws('|',
    so.customer_po, coalesce(so.delivery_address_id::text, ''), so.special_instructions,
    (SELECT coalesce(string_agg(concat_ws(';', l.line_no, l.part_id, l.description, l.quantity,
                                          l.price, l.price_unit_code, l.due_on, l.customer_po),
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

ALTER TABLE sales_orders ADD COLUMN ack_sent_digest text;

-- Acknowledgements already sent: nothing says what they held, so they count as matching the
-- order as it stands.
UPDATE sales_orders SET ack_sent_digest = order_ack_digest(order_no)
WHERE ack_sent_at IS NOT NULL;
