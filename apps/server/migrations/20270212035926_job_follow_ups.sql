-- A job that makes again what a customer's return scrapped (D2-6), for the return's line. It is
-- made for the order line like any other: its own job, or one split from it.
ALTER TABLE works_orders
  ADD COLUMN customer_return_line_id integer REFERENCES customer_return_lines (id);
CREATE INDEX works_orders_customer_return_line_idx ON works_orders (customer_return_line_id)
  WHERE customer_return_line_id IS NOT NULL;

-- The acknowledgement prints the order's date, which can now be corrected, and says which lines
-- are for an exact quantity or go on disposable pallets, so changing any of them means sending it
-- again. One that had not changed since it was sent takes the new fingerprint, so this marks none
-- "changed since sent".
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
                                            WHERE c.sales_order_line_id = l.id),
                                          CASE WHEN l.own_ship_to THEN
                                            'ship to ' || coalesce(l.delivery_address_id::text,
                                                                   'account') END,
                                          CASE WHEN l.exact_qty THEN 'exact' END,
                                          CASE WHEN l.disposable_pallets THEN 'disposable' END),
                                '/' ORDER BY l.line_no), '')
     FROM sales_order_lines l
     WHERE l.order_no = so.order_no AND l.status <> 'cancelled'),
    (SELECT coalesce(string_agg(concat_ws(';', ch.description, ch.value, ch.recurring),
                                '/' ORDER BY ch.id), '')
     FROM sales_order_charges ch
     WHERE ch.order_no = so.order_no),
    'ordered by ' || so.contact_id,
    'dated ' || so.order_date))
  FROM sales_orders so
  WHERE so.order_no = p_order_no
$$;

UPDATE sales_orders SET ack_sent_digest = order_ack_digest(order_no)
WHERE order_no IN (SELECT order_no FROM ack_unchanged)
  AND ack_sent_digest <> order_ack_digest(order_no);
