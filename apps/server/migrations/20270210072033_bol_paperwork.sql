-- Shipping paperwork (docs/transport.md, "Carrier BOLs"; docs/sales.md, "Ordered by").

-- A ship-to whose goods always go blind: a new BOL to it starts blind.
ALTER TABLE delivery_addresses ADD COLUMN always_blind boolean NOT NULL DEFAULT false;

-- What a carrier wants on its bill of lading. All optional: most BOLs go on our own truck.
ALTER TABLE despatch_notes
  ADD COLUMN pro_number text NOT NULL DEFAULT '',
  -- Who the carrier bills, when it is not the shipper or the consignee, as printed.
  ADD COLUMN freight_bill_to text NOT NULL DEFAULT '',
  ADD COLUMN freight_class text NOT NULL DEFAULT '',
  ADD COLUMN declared_value numeric(12, 2) CHECK (declared_value >= 0);

-- The same, as keyed on a draft, for the BOL it becomes.
ALTER TABLE draft_despatches ADD COLUMN carrier_details jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Who at the customer placed the order.
ALTER TABLE sales_orders
  ADD COLUMN contact_id integer REFERENCES contacts (id) ON DELETE SET NULL;
CREATE INDEX sales_orders_contact_idx ON sales_orders (contact_id) WHERE contact_id IS NOT NULL;

-- The acknowledgement now prints who ordered as well, so changing that changes what it says.
-- `concat_ws` leaves a NULL out and no order has a contact yet, so every order keeps the
-- fingerprint it was sent with.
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
     WHERE ch.order_no = so.order_no),
    'ordered by ' || so.contact_id))
  FROM sales_orders so
  WHERE so.order_no = p_order_no
$$;
