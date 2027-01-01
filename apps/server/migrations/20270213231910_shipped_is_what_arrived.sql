-- Drop-ships are billed for what the supplier delivered, freight on a load somebody else pays for
-- says why, and a BOL that has gone keeps the address it went to. Rows that exist keep their
-- values: an address changed before now is not known any more, and an invoice still pending is
-- lowered when its PO line next changes.

-- An amendment RL One made itself, because the receipt of a drop-ship said less (or more) arrived.
ALTER TABLE invoice_amendments ADD COLUMN by_receipt boolean NOT NULL DEFAULT false;

-- Why freight is billed on a load whose freight the customer or a third party pays the carrier.
ALTER TABLE despatch_notes ADD COLUMN freight_reason text NOT NULL DEFAULT '';

-- Where a BOL that has gone went, kept from the day that address changed; null while it stands.
ALTER TABLE despatch_notes ADD COLUMN kept_address jsonb
  CHECK (jsonb_typeof(kept_address) = 'object');
UPDATE change_history_tables SET skipped_columns = skipped_columns || '{kept_address}'::text[]
WHERE table_name = 'despatch_notes';

CREATE INDEX despatch_lines_drop_ship ON despatch_lines (despatch_no) WHERE drop_ship;
CREATE INDEX despatch_notes_address ON despatch_notes (delivery_address_id);

-- Whether the supplier delivers all of a BOL straight to the customer, so no truck of ours does.
CREATE FUNCTION supplier_delivers(for_despatch integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM despatch_lines l WHERE l.despatch_no = $1 AND l.drop_ship)
     AND NOT EXISTS (SELECT 1 FROM despatch_lines l WHERE l.despatch_no = $1 AND NOT l.drop_ship)
$$;

-- What of order line `for_line` was shipped direct on BOLs that stand, those before BOL line
-- `before_line` (null: all of them). Goods returned to ship again are not counted: they go again.
CREATE FUNCTION shipped_direct(for_line integer, before_line integer) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(l.quantity - coalesce((
           SELECT sum(rl.quantity) FROM customer_return_lines rl
           JOIN customer_returns r ON r.id = rl.return_id
           WHERE rl.despatch_line_id = l.id AND r.reopen_lines AND r.cancelled_at IS NULL), 0)), 0)
  FROM despatch_lines l JOIN despatch_notes n ON n.despatch_no = l.despatch_no
  WHERE l.sales_order_line_id = $1 AND l.drop_ship AND n.status = 'confirmed'
    AND ($2 IS NULL OR l.id < $2)
$$;

-- What the supplier's POs delivered to the customer say of order line `for_line`: no row when
-- there is none. `received` counts the receipts of goods that went straight to the customer;
-- `closed` once every line is complete, so nothing more is to come; `first_at` is when the first
-- of those receipts was booked.
CREATE FUNCTION direct_supply(for_line integer)
RETURNS TABLE (po_no integer, received numeric, closed boolean, first_at timestamptz,
               received_on date)
LANGUAGE sql STABLE AS $$
  SELECT min(l.po_no), coalesce(sum(g.quantity), 0), bool_and(l.status = 'complete'),
         min(g.first_at), max(g.received_on)
  FROM purchase_order_lines l
  JOIN purchase_orders po ON po.po_no = l.po_no
  LEFT JOIN LATERAL (
    SELECT sum(gl.quantity) AS quantity, min(gr.created_at) AS first_at,
           max(gr.received_on) AS received_on
    FROM goods_receipt_lines gl JOIN goods_receipts gr ON gr.grn_no = gl.grn_no
    WHERE gl.po_line_id = l.id AND gr.direct_to_customer AND gr.cancelled_at IS NULL
  ) g ON true
  WHERE l.sales_order_line_id = $1 AND po.type = 'back_to_back' AND po.deliver_to = 'customer'
    AND po.status <> 'cancelled' AND l.status <> 'cancelled'
  HAVING count(*) > 0
$$;

-- The drop-ship lines of a BOL and how much of each the supplier delivered: its receipts go to the
-- order line's BOLs in turn. `po_no` is null when the PO was cancelled, and `received` false when
-- nobody booked a receipt, which says nothing about what arrived.
CREATE FUNCTION direct_arrivals(for_despatch integer)
RETURNS TABLE (despatch_line_id integer, sales_order_line_id integer, po_no integer,
               shipped numeric, arrived numeric, received boolean, closed boolean,
               first_at timestamptz, received_on date)
LANGUAGE sql STABLE AS $$
  SELECT l.id, l.sales_order_line_id, s.po_no, l.quantity,
         least(l.quantity, greatest(coalesce(s.received, 0)
                                    - shipped_direct(l.sales_order_line_id, l.id), 0)),
         coalesce(s.received, 0) > 0, coalesce(s.closed, false), s.first_at, s.received_on
  FROM despatch_lines l
  LEFT JOIN LATERAL direct_supply(l.sales_order_line_id) s ON true
  WHERE l.despatch_no = $1 AND l.drop_ship
$$;

-- Whether BOL `n` has gone to its address, so a change of that address is not for it: delivered or
-- signed for, out on a truck, or shipped before today. One still here follows the change: waiting
-- on a planned trip, come back or taken off a trip to go again, or shipping today or later.
CREATE FUNCTION bol_has_gone(n despatch_notes) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = n.despatch_no)
      OR EXISTS (SELECT 1 FROM despatch_proofs p WHERE p.despatch_no = n.despatch_no)
      OR n.proof_on_file_at IS NOT NULL
      OR coalesce(
           (SELECT t.status <> 'planned' FROM trip_stops ts JOIN trips t ON t.trip_no = ts.trip_no
            WHERE ts.despatch_no = n.despatch_no AND ts.not_delivered_id IS NULL LIMIT 1),
           n.off_trip_no IS NULL AND n.despatch_date < current_date
             AND NOT EXISTS (SELECT 1 FROM delivery_history h
                             WHERE h.despatch_no = n.despatch_no AND h.replaced_at IS NULL))
$$;

CREATE FUNCTION keep_bol_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'customers' THEN
    UPDATE despatch_notes n
    SET kept_address = jsonb_build_object(
      'name', OLD.name, 'lines', OLD.address_lines, 'city', OLD.city, 'region', OLD.region,
      'postcode', OLD.postcode, 'country', OLD.country, 'phone', OLD.phone)
    WHERE n.customer_code = NEW.code AND n.delivery_address_id IS NULL
      AND n.kept_address IS NULL AND n.status = 'confirmed' AND bol_has_gone(n);
  ELSE
    UPDATE despatch_notes n
    SET kept_address = jsonb_build_object(
      'name', OLD.name, 'lines', OLD.address_lines, 'city', OLD.city, 'region', OLD.region,
      'postcode', OLD.postcode, 'country', OLD.country, 'phone', OLD.phone,
      'contactName', OLD.contact_name)
    WHERE n.delivery_address_id = OLD.id AND n.kept_address IS NULL AND n.status = 'confirmed'
      AND bol_has_gone(n);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER keep_bol_address AFTER UPDATE ON delivery_addresses FOR EACH ROW
  WHEN ((OLD.name, OLD.address_lines, OLD.city, OLD.region, OLD.postcode, OLD.country)
        IS DISTINCT FROM
        (NEW.name, NEW.address_lines, NEW.city, NEW.region, NEW.postcode, NEW.country))
  EXECUTE FUNCTION keep_bol_address();
CREATE TRIGGER keep_bol_address AFTER UPDATE ON customers FOR EACH ROW
  WHEN ((OLD.name, OLD.address_lines, OLD.city, OLD.region, OLD.postcode, OLD.country)
        IS DISTINCT FROM
        (NEW.name, NEW.address_lines, NEW.city, NEW.region, NEW.postcode, NEW.country))
  EXECUTE FUNCTION keep_bol_address();

-- An invoice names the address its BOL kept, not the one that took its place.
CREATE OR REPLACE FUNCTION keep_invoice_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT
    jsonb_build_object('name', c.name, 'lines', c.address_lines, 'city', c.city,
                       'region', c.region, 'postcode', c.postcode, 'country', c.country,
                       'phone', c.phone),
    CASE WHEN d.kept_address IS NOT NULL THEN
      (d.kept_address - 'contactName')
        || jsonb_build_object('name', coalesce(nullif(d.kept_address ->> 'name', ''), c.name))
    WHEN a.id IS NOT NULL THEN
      jsonb_build_object('name', coalesce(nullif(a.name, ''), c.name), 'lines', a.address_lines,
                         'city', a.city, 'region', a.region, 'postcode', a.postcode,
                         'country', a.country, 'phone', a.phone)
    END,
    invoice_terms(NEW.type, coalesce(NEW.deposit_order_no, NEW.sales_order_no), c.code,
                  c.payment_terms),
    c.tax_number
  INTO NEW.bill_to, NEW.ship_to, NEW.payment_terms, NEW.customer_tax_number
  FROM customers c
  LEFT JOIN delivery_addresses a ON a.id = NEW.delivery_address_id
  LEFT JOIN despatch_notes d ON d.despatch_no = NEW.despatch_no
  WHERE c.code = NEW.customer_code;
  IF TG_OP = 'INSERT' OR OLD.bill_to IS NULL THEN
    SELECT CASE WHEN credited.bill_to IS NULL THEN c.rep_code ELSE credited.rep_code END
    INTO NEW.rep_code
    FROM customers c
    LEFT JOIN invoices credited ON credited.id = NEW.credited_invoice_id
    WHERE c.code = NEW.customer_code;
  END IF;
  RETURN NEW;
END $$;
