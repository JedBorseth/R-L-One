-- An order line can ship somewhere other than its order (D-28). `own_ship_to` false: the line
-- goes wherever the order goes, now and after the order is moved, as every line does today.
-- True: it goes to `delivery_address_id`, or with none to the account's own address.
ALTER TABLE sales_order_lines
  ADD COLUMN own_ship_to boolean NOT NULL DEFAULT false,
  ADD COLUMN delivery_address_id integer REFERENCES delivery_addresses (id),
  ADD CONSTRAINT sales_order_lines_ship_to_check
    CHECK (own_ship_to OR delivery_address_id IS NULL);

-- What a customs invoice says of an item (O-11), on the item so every version has it. No origin
-- is Canada for an item made here, and not known for one bought in.
ALTER TABLE specs
  ADD COLUMN hs_code text NOT NULL DEFAULT '' CHECK (hs_code ~ '^[0-9.]{0,14}$'),
  ADD COLUMN origin_country text CHECK (origin_country ~ '^[A-Z]{2}$');

-- A line's own ship-to is printed on the acknowledgement, so changing it means sending it again.
-- Lines without one add nothing, so no acknowledgement already sent reads as changed.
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
                                                                   'account') END),
                                '/' ORDER BY l.line_no), '')
     FROM sales_order_lines l
     WHERE l.order_no = so.order_no AND l.status <> 'cancelled'),
    (SELECT coalesce(string_agg(concat_ws(';', ch.description, ch.value, ch.recurring),
                                '/' ORDER BY ch.id), '')
     FROM sales_order_charges ch
     WHERE ch.order_no = so.order_no),
    'ordered by ' || so.contact_id))
  FROM sales_orders so
  WHERE so.order_no = p_order_no
$$;
