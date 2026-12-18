-- The pallet charge (docs/quoting.md, "The pallet charge"): what each pallet costs the
-- customer, CAD, billed on its own and never in the unit price. The price belongs to the item;
-- a quote starts it, and an order line keeps the one it was entered with, which the invoice of
-- each despatch bills times the pallets it used.
--
-- NULL is no pallet charge, so every quote, item and order already here behaves as it did.
-- 0 is free.
ALTER TABLE quotes ADD COLUMN pallet_price numeric(12, 2) CHECK (pallet_price >= 0);
ALTER TABLE spec_versions ADD COLUMN pallet_price numeric(12, 2) CHECK (pallet_price >= 0);
ALTER TABLE sales_order_lines ADD COLUMN pallet_price numeric(12, 2) CHECK (pallet_price >= 0);

-- The acknowledgement prints the pallet charge as an estimate, so changing a line's price per
-- pallet changes what it says. `concat_ws` leaves a NULL out, so an order with no pallet charge
-- keeps the fingerprint it was sent with.
CREATE OR REPLACE FUNCTION order_ack_digest(p_order_no integer) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT md5(concat_ws('|',
    so.customer_po, coalesce(so.delivery_address_id::text, ''), so.special_instructions,
    (SELECT coalesce(string_agg(concat_ws(';', l.line_no, l.part_id, l.description, l.quantity,
                                          l.price, l.price_unit_code, l.due_on, l.customer_po,
                                          'pallet ' || l.pallet_price),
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
