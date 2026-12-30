-- Global search (⌘K) finds trips, customer and supplier returns, samples, customer requests,
-- quote requests, supplier quote requests and complaints. Built as the other kinds are
-- (20261228170000_search_documents.sql). No document holds who asked for something or a
-- contact's details: those are hidden from staff without `contacts.view`.

-- A truck's run: who it goes to, and the BOLs, orders and POs on it. `kind` tells the two
-- kinds of trip apart: they open on different screens.
CREATE VIEW search_trip_docs AS
SELECT t.trip_no AS id,
       CASE t.kind WHEN 'collection' THEN 'collection_trip' ELSE 'trip' END AS kind,
       t.trip_no::text AS key, 'RT-' || t.trip_no AS number,
       concat_ws(' · ', k.name, r.name) AS title,
       coalesce(a.names, '') AS subtitle, NULL::text AS account_code, t.status,
       t.status <> 'done' AS is_open, t.trip_date AS doc_date, t.trip_no::bigint AS seq,
       t.trip_no::text AS number_alt,
       search_text(concat_ws(' ', 'RT-' || t.trip_no, k.code, k.name, r.name, a.codes, a.names,
                             b.despatch_nos, o.order_nos, p.po_nos)) AS haystack
FROM trips t
JOIN trucks k ON k.code = t.truck_code
LEFT JOIN drivers r ON r.code = t.driver_code
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT x.code, ' ' ORDER BY x.code) AS codes,
         string_agg(DISTINCT x.name, ', ' ORDER BY x.name) AS names
  FROM (
    SELECT c.code, c.name FROM trip_stops s
    JOIN despatch_notes d ON d.despatch_no = s.despatch_no
    JOIN customers c ON c.code = d.customer_code
    WHERE s.trip_no = t.trip_no
    UNION
    SELECT c.code, c.name FROM trip_order_lines tl
    JOIN sales_order_lines l ON l.id = tl.sales_order_line_id
    JOIN sales_orders so ON so.order_no = l.order_no
    JOIN customers c ON c.code = so.customer_code
    WHERE tl.trip_no = t.trip_no
    UNION
    SELECT s.code, s.name FROM trip_pickups tp
    JOIN suppliers s ON s.code = tp.supplier_code
    WHERE tp.trip_no = t.trip_no
    UNION
    SELECT s.code, s.name FROM trip_collections tc
    JOIN purchase_order_lines pl ON pl.id = tc.purchase_order_line_id
    JOIN purchase_orders po ON po.po_no = pl.po_no
    JOIN suppliers s ON s.code = po.supplier_code
    WHERE tc.trip_no = t.trip_no
  ) x
) a
CROSS JOIN LATERAL (
  SELECT string_agg(s.despatch_no::text, ' ' ORDER BY s.despatch_no) AS despatch_nos
  FROM trip_stops s WHERE s.trip_no = t.trip_no
) b
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT x.order_no::text, ' ') AS order_nos
  FROM (
    SELECT l.order_no FROM trip_stops s
    JOIN despatch_lines dl ON dl.despatch_no = s.despatch_no
    JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
    WHERE s.trip_no = t.trip_no
    UNION
    SELECT l.order_no FROM trip_order_lines tl
    JOIN sales_order_lines l ON l.id = tl.sales_order_line_id
    WHERE tl.trip_no = t.trip_no
  ) x
) o
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT pl.po_no::text, ' ') AS po_nos
  FROM trip_collections tc
  JOIN purchase_order_lines pl ON pl.id = tc.purchase_order_line_id
  WHERE tc.trip_no = t.trip_no
) p;

CREATE VIEW search_customer_return_docs AS
SELECT r.id, 'customer_return' AS kind, r.id::text AS key, r.id::text AS number,
       c.name AS title,
       concat_ws(' · ', 'BOL ' || r.despatch_no, 'Order ' || o.order_nos) AS subtitle,
       r.customer_code AS account_code,
       CASE WHEN r.cancelled_at IS NULL THEN '' ELSE 'cancelled' END AS status,
       r.cancelled_at IS NULL AS is_open, r.returned_on AS doc_date, r.id::bigint AS seq,
       NULL::text AS number_alt,
       search_text(concat_ws(' ', r.id, c.code, c.name, r.despatch_no, o.order_nos)) AS haystack
FROM customer_returns r
JOIN customers c ON c.code = r.customer_code
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT l.order_no::text, ', ') AS order_nos
  FROM customer_return_lines rl
  JOIN sales_order_lines l ON l.id = rl.sales_order_line_id
  WHERE rl.return_id = r.id
) o;

CREATE VIEW search_supplier_return_docs AS
SELECT r.id, 'supplier_return' AS kind, r.id::text AS key, r.id::text AS number,
       s.name AS title,
       concat_ws(' · ', 'PO ' || g.po_no, 'Receipt ' || g.grn_no) AS subtitle,
       po.supplier_code AS account_code,
       CASE WHEN r.cancelled_at IS NULL THEN '' ELSE 'cancelled' END AS status,
       r.cancelled_at IS NULL AS is_open, r.returned_on AS doc_date, r.id::bigint AS seq,
       NULL::text AS number_alt,
       search_text(concat_ws(' ', r.id, s.code, s.name, g.po_no, g.grn_no)) AS haystack
FROM supplier_returns r
JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
JOIN goods_receipts g ON g.grn_no = gl.grn_no
JOIN purchase_orders po ON po.po_no = g.po_no
JOIN suppliers s ON s.code = po.supplier_code;

-- A sample has no number of its own beyond its item's: it is shown, and opened, by the item.
CREATE VIEW search_sample_docs AS
SELECT sa.id, 'sample' AS kind, sa.id::text AS key, s.item_no AS number,
       concat_ws(' · ', 'Sample ' || sa.sample_no, nullif(v.description, '')) AS title,
       concat_ws(' · ', c.name, nullif(v.customer_ref, '')) AS subtitle,
       s.customer_code AS account_code, sa.status, sa.status = 'pending' AS is_open,
       sa.requested_on AS doc_date, sa.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', s.item_no, 'sample ' || sa.sample_no, c.code, c.name,
                             v.customer_ref, v.alt_ref, v.description)) AS haystack
FROM spec_samples sa
JOIN specs s ON s.id = sa.spec_id
JOIN customers c ON c.code = s.customer_code
LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = sa.version_no;

CREATE VIEW search_customer_request_docs AS
SELECT r.id, 'customer_request' AS kind, r.id::text AS key, r.id::text AS number,
       c.name AS title,
       concat_ws(' · ', CASE r.kind WHEN 'quote' THEN 'Quote' ELSE 'Repeat order' END,
                 nullif(r.description, ''), 'Item ' || s.item_no,
                 search_po_label(r.customer_po)) AS subtitle,
       r.customer_code AS account_code, r.status, r.status = 'new' AS is_open,
       (r.created_at AT TIME ZONE 'America/Vancouver')::date AS doc_date, r.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', r.id, c.code, c.name, r.description, r.customer_ref,
                             r.customer_po, r.dimensions, s.item_no, r.order_no)) AS haystack
FROM portal_requests r
JOIN customers c ON c.code = r.customer_code
LEFT JOIN specs s ON s.id = r.spec_id;

-- What somebody asked us to price. Who at the company asked is left out, as above.
CREATE VIEW search_quote_request_docs AS
SELECT r.id, 'quote_request' AS kind, r.id::text AS key, r.id::text AS number,
       coalesce(c.name, r.company) AS title, r.title AS subtitle,
       r.customer_code AS account_code,
       CASE WHEN r.closed_at IS NULL THEN '' ELSE 'closed' END AS status,
       r.closed_at IS NULL AS is_open,
       (r.created_at AT TIME ZONE 'America/Vancouver')::date AS doc_date, r.id::bigint AS seq,
       NULL::text AS number_alt,
       search_text(concat_ws(' ', r.id, c.code, coalesce(c.name, r.company), r.title)) AS haystack
FROM quote_requests r
LEFT JOIN customers c ON c.code = r.customer_code;

CREATE VIEW search_supplier_request_docs AS
SELECT r.request_no AS id, 'supplier_request' AS kind, r.request_no::text AS key,
       r.request_no::text AS number, s.name AS title,
       concat_ws('', i.first_description,
                 CASE WHEN i.items > 1 THEN ' +' || i.items - 1 || ' more' END) AS subtitle,
       r.supplier_code AS account_code,
       CASE WHEN r.cancelled_at IS NOT NULL THEN 'cancelled'
            WHEN r.replied_on IS NOT NULL THEN 'replied'
            WHEN r.sent_at IS NOT NULL THEN 'sent' ELSE 'draft' END AS status,
       r.cancelled_at IS NULL AND r.replied_on IS NULL AS is_open,
       (r.created_at AT TIME ZONE 'America/Vancouver')::date AS doc_date, r.request_no::bigint AS seq,
       NULL::text AS number_alt,
       search_text(concat_ws(' ', r.request_no, s.code, s.name, i.words)) AS haystack
FROM supplier_requests r
JOIN suppliers s ON s.code = r.supplier_code
CROSS JOIN LATERAL (
  SELECT count(*) AS items, (array_agg(ri.description ORDER BY ri.seq))[1] AS first_description,
         string_agg(concat_ws(' ', sp.item_no, ri.description), ' ' ORDER BY ri.seq) AS words
  FROM supplier_request_items ri LEFT JOIN specs sp ON sp.id = ri.spec_id
  WHERE ri.request_no = r.request_no
) i;

CREATE VIEW search_complaint_docs AS
SELECT x.id, 'complaint' AS kind, x.id::text AS key, x.id::text AS number, c.name AS title,
       concat_ws(' · ', rc.description, 'Order ' || x.order_no, 'BOL ' || x.despatch_no)
         AS subtitle,
       x.customer_code AS account_code, x.status, x.status = 'open' AS is_open,
       x.raised_on AS doc_date, x.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', x.id, c.code, c.name, rc.description, x.order_no,
                             x.despatch_no)) AS haystack
FROM complaints x
JOIN customers c ON c.code = x.customer_code
JOIN reference_codes rc ON rc.kind = x.reason_k AND rc.code = x.reason_code;

-- The same as every other search_refresh_<kind>.
DO $do$
DECLARE
  v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['trip', 'customer_return', 'supplier_return', 'sample',
                           'customer_request', 'quote_request', 'supplier_request',
                           'complaint'] LOOP
    EXECUTE format($create$
      CREATE FUNCTION %1$I(p_ids integer[]) RETURNS void LANGUAGE plpgsql AS $body$
      BEGIN
        IF p_ids = '{}' THEN RETURN; END IF;
        PERFORM 1 FROM search_documents
        WHERE kind IN (%3$s) AND key = ANY (p_ids::text[])
        ORDER BY kind, key FOR NO KEY UPDATE;

        INSERT INTO search_documents AS d
          (kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
           number_alt, haystack)
        SELECT kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
               number_alt, haystack
        FROM %2$I WHERE id = ANY (p_ids)
        ON CONFLICT (kind, key) DO UPDATE SET
          number = EXCLUDED.number, title = EXCLUDED.title, subtitle = EXCLUDED.subtitle,
          account_code = EXCLUDED.account_code, status = EXCLUDED.status,
          is_open = EXCLUDED.is_open, doc_date = EXCLUDED.doc_date, seq = EXCLUDED.seq,
          number_alt = EXCLUDED.number_alt, haystack = EXCLUDED.haystack
        WHERE (d.number, d.title, d.subtitle, d.account_code, d.status, d.is_open, d.doc_date,
               d.seq, d.number_alt, d.haystack)
          IS DISTINCT FROM
              (EXCLUDED.number, EXCLUDED.title, EXCLUDED.subtitle, EXCLUDED.account_code,
               EXCLUDED.status, EXCLUDED.is_open, EXCLUDED.doc_date, EXCLUDED.seq,
               EXCLUDED.number_alt, EXCLUDED.haystack);
      END
      $body$ $create$,
      'search_refresh_' || v, 'search_' || v || '_docs',
      CASE v WHEN 'trip' THEN '''trip'', ''collection_trip''' ELSE quote_literal(v) END);
  END LOOP;
END
$do$;

-- The records themselves.
CREATE FUNCTION search_trips_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents
    WHERE kind IN ('trip', 'collection_trip') AND key = OLD.trip_no::text;
  ELSE
    PERFORM search_refresh_trip(ARRAY[NEW.trip_no]);
  END IF;
  RETURN NULL;
END
$$;

-- What is on a trip: its stops, planned order lines, collection stops and PO lines.
CREATE FUNCTION search_trip_parts_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM search_refresh_trip(ARRAY[OLD.trip_no]); END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD) THEN
    PERFORM search_refresh_trip(ARRAY[NEW.trip_no]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_customer_returns_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'customer_return' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_customer_return(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_customer_return_lines_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_customer_return(
    ARRAY[CASE WHEN TG_OP = 'DELETE' THEN OLD.return_id ELSE NEW.return_id END]);
  RETURN NULL;
END
$$;

CREATE FUNCTION search_supplier_returns_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'supplier_return' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_supplier_return(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_spec_samples_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'sample' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_sample(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_portal_requests_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'customer_request' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_customer_request(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_quote_requests_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'quote_request' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_quote_request(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_supplier_requests_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'supplier_request' AND key = OLD.request_no::text;
  ELSE
    PERFORM search_refresh_supplier_request(ARRAY[NEW.request_no]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_supplier_request_items_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_supplier_request(
    ARRAY[CASE WHEN TG_OP = 'DELETE' THEN OLD.request_no ELSE NEW.request_no END]);
  RETURN NULL;
END
$$;

CREATE FUNCTION search_complaints_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'complaint' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_complaint(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

DO $do$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('trips', 'trips', ARRAY['trip_date', 'truck_code', 'driver_code', 'status', 'kind']),
    ('trip_stops', 'trip_parts', ARRAY['trip_no', 'despatch_no']),
    ('trip_order_lines', 'trip_parts', ARRAY['trip_no', 'sales_order_line_id']),
    ('trip_pickups', 'trip_parts', ARRAY['trip_no', 'supplier_code']),
    ('trip_collections', 'trip_parts', ARRAY['trip_no', 'purchase_order_line_id']),
    ('customer_returns', 'customer_returns',
      ARRAY['despatch_no', 'customer_code', 'returned_on', 'cancelled_at']),
    ('customer_return_lines', 'customer_return_lines',
      ARRAY['return_id', 'sales_order_line_id']),
    ('supplier_returns', 'supplier_returns',
      ARRAY['grn_line_id', 'returned_on', 'cancelled_at']),
    ('spec_samples', 'spec_samples',
      ARRAY['spec_id', 'sample_no', 'version_no', 'requested_on', 'status']),
    ('portal_requests', 'portal_requests',
      ARRAY['kind', 'customer_code', 'status', 'description', 'customer_ref', 'customer_po',
            'dimensions', 'spec_id', 'order_no']),
    ('quote_requests', 'quote_requests',
      ARRAY['customer_code', 'company', 'title', 'closed_at']),
    ('supplier_requests', 'supplier_requests',
      ARRAY['supplier_code', 'sent_at', 'replied_on', 'cancelled_at']),
    ('supplier_request_items', 'supplier_request_items',
      ARRAY['request_no', 'seq', 'spec_id', 'description']),
    ('complaints', 'complaints',
      ARRAY['customer_code', 'order_no', 'despatch_no', 'reason_code', 'raised_on', 'status'])
  ) AS tables(name, fn, columns) LOOP
    EXECUTE format(
      'CREATE TRIGGER search_added_or_deleted AFTER INSERT OR DELETE ON %I
       FOR EACH ROW EXECUTE FUNCTION %I()',
      t.name, 'search_' || t.fn || '_changed');
    EXECUTE format(
      'CREATE TRIGGER search_updated AFTER UPDATE OF %2$s ON %1$I
       FOR EACH ROW WHEN ((%3$s) IS DISTINCT FROM (%4$s)) EXECUTE FUNCTION %5$I()',
      t.name,
      (SELECT string_agg(format('%I', c), ', ') FROM unnest(t.columns) c),
      (SELECT string_agg(format('OLD.%I', c), ', ') FROM unnest(t.columns) c),
      (SELECT string_agg(format('NEW.%I', c), ', ') FROM unnest(t.columns) c),
      'search_' || t.fn || '_changed');
  END LOOP;
END
$do$;

-- What else these documents show. Triggers of their own, beside the ones those tables already
-- have (`search_updated`), and named to run after them and after a foreign key's cascade.

CREATE FUNCTION search_customers_renamed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT s.trip_no FROM despatch_notes d JOIN trip_stops s ON s.despatch_no = d.despatch_no
    WHERE d.customer_code = NEW.code
    UNION
    SELECT tl.trip_no FROM sales_orders so
    JOIN sales_order_lines l ON l.order_no = so.order_no
    JOIN trip_order_lines tl ON tl.sales_order_line_id = l.id
    WHERE so.customer_code = NEW.code));
  PERFORM search_refresh_customer_return(ARRAY(
    SELECT id FROM customer_returns WHERE customer_code = NEW.code));
  PERFORM search_refresh_sample(ARRAY(
    SELECT sa.id FROM specs s JOIN spec_samples sa ON sa.spec_id = s.id
    WHERE s.customer_code = NEW.code));
  PERFORM search_refresh_customer_request(ARRAY(
    SELECT id FROM portal_requests WHERE customer_code = NEW.code));
  PERFORM search_refresh_quote_request(ARRAY(
    SELECT id FROM quote_requests WHERE customer_code = NEW.code));
  PERFORM search_refresh_complaint(ARRAY(
    SELECT id FROM complaints WHERE customer_code = NEW.code));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF code, name ON customers FOR EACH ROW
  WHEN ((OLD.code, OLD.name) IS DISTINCT FROM (NEW.code, NEW.name))
  EXECUTE FUNCTION search_customers_renamed();

CREATE FUNCTION search_suppliers_renamed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT trip_no FROM trip_pickups WHERE supplier_code = NEW.code
    UNION
    SELECT tc.trip_no FROM purchase_orders po
    JOIN purchase_order_lines pl ON pl.po_no = po.po_no
    JOIN trip_collections tc ON tc.purchase_order_line_id = pl.id
    WHERE po.supplier_code = NEW.code));
  PERFORM search_refresh_supplier_return(ARRAY(
    SELECT r.id FROM purchase_orders po
    JOIN goods_receipts g ON g.po_no = po.po_no
    JOIN goods_receipt_lines gl ON gl.grn_no = g.grn_no
    JOIN supplier_returns r ON r.grn_line_id = gl.id
    WHERE po.supplier_code = NEW.code));
  PERFORM search_refresh_supplier_request(ARRAY(
    SELECT request_no FROM supplier_requests WHERE supplier_code = NEW.code));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF code, name ON suppliers FOR EACH ROW
  WHEN ((OLD.code, OLD.name) IS DISTINCT FROM (NEW.code, NEW.name))
  EXECUTE FUNCTION search_suppliers_renamed();

CREATE FUNCTION search_trucks_renamed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(SELECT trip_no FROM trips WHERE truck_code = NEW.code));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated AFTER UPDATE OF code, name ON trucks FOR EACH ROW
  WHEN ((OLD.code, OLD.name) IS DISTINCT FROM (NEW.code, NEW.name))
  EXECUTE FUNCTION search_trucks_renamed();

CREATE FUNCTION search_drivers_renamed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(SELECT trip_no FROM trips WHERE driver_code = NEW.code));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated AFTER UPDATE OF name ON drivers FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION search_drivers_renamed();

-- A shipment, order or PO given to another account, and goods moved between them.
CREATE FUNCTION search_despatch_notes_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT trip_no FROM trip_stops WHERE despatch_no = NEW.despatch_no));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF customer_code ON despatch_notes FOR EACH ROW
  WHEN (OLD.customer_code IS DISTINCT FROM NEW.customer_code)
  EXECUTE FUNCTION search_despatch_notes_moved();

CREATE FUNCTION search_despatch_lines_trips() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT trip_no FROM trip_stops
    WHERE despatch_no IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.despatch_no END,
                          CASE WHEN TG_OP <> 'DELETE' THEN NEW.despatch_no END)));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_added_or_deleted_more AFTER INSERT OR DELETE ON despatch_lines
  FOR EACH ROW EXECUTE FUNCTION search_despatch_lines_trips();
CREATE TRIGGER search_updated_more AFTER UPDATE OF despatch_no, sales_order_line_id
  ON despatch_lines FOR EACH ROW
  WHEN ((OLD.despatch_no, OLD.sales_order_line_id)
        IS DISTINCT FROM (NEW.despatch_no, NEW.sales_order_line_id))
  EXECUTE FUNCTION search_despatch_lines_trips();

CREATE FUNCTION search_sales_orders_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT tl.trip_no FROM sales_order_lines l
    JOIN trip_order_lines tl ON tl.sales_order_line_id = l.id
    WHERE l.order_no = NEW.order_no));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF customer_code ON sales_orders FOR EACH ROW
  WHEN (OLD.customer_code IS DISTINCT FROM NEW.customer_code)
  EXECUTE FUNCTION search_sales_orders_moved();

CREATE FUNCTION search_sales_order_lines_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT trip_no FROM trip_order_lines WHERE sales_order_line_id = NEW.id
    UNION
    SELECT s.trip_no FROM despatch_lines dl JOIN trip_stops s ON s.despatch_no = dl.despatch_no
    WHERE dl.sales_order_line_id = NEW.id));
  PERFORM search_refresh_customer_return(ARRAY(
    SELECT return_id FROM customer_return_lines WHERE sales_order_line_id = NEW.id));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF order_no ON sales_order_lines FOR EACH ROW
  WHEN (OLD.order_no IS DISTINCT FROM NEW.order_no)
  EXECUTE FUNCTION search_sales_order_lines_moved();

CREATE FUNCTION search_purchase_orders_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_trip(ARRAY(
    SELECT tc.trip_no FROM purchase_order_lines pl
    JOIN trip_collections tc ON tc.purchase_order_line_id = pl.id
    WHERE pl.po_no = NEW.po_no));
  PERFORM search_refresh_supplier_return(ARRAY(
    SELECT r.id FROM goods_receipts g
    JOIN goods_receipt_lines gl ON gl.grn_no = g.grn_no
    JOIN supplier_returns r ON r.grn_line_id = gl.id
    WHERE g.po_no = NEW.po_no));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF supplier_code ON purchase_orders FOR EACH ROW
  WHEN (OLD.supplier_code IS DISTINCT FROM NEW.supplier_code)
  EXECUTE FUNCTION search_purchase_orders_moved();

-- An item renumbered or given to another customer, and what one of its versions is called.
CREATE FUNCTION search_specs_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_sample(ARRAY(SELECT id FROM spec_samples WHERE spec_id = NEW.id));
  IF NEW.item_no <> OLD.item_no THEN
    PERFORM search_refresh_customer_request(ARRAY(
      SELECT id FROM portal_requests WHERE spec_id = NEW.id));
    PERFORM search_refresh_supplier_request(ARRAY(
      SELECT request_no FROM supplier_request_items WHERE spec_id = NEW.id));
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF item_no, customer_code ON specs FOR EACH ROW
  WHEN ((OLD.item_no, OLD.customer_code) IS DISTINCT FROM (NEW.item_no, NEW.customer_code))
  EXECUTE FUNCTION search_specs_moved();

CREATE FUNCTION search_spec_versions_samples() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_sample(ARRAY(
    SELECT id FROM spec_samples WHERE spec_id = NEW.spec_id AND version_no = NEW.version_no));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated_more AFTER UPDATE OF description, customer_ref, alt_ref
  ON spec_versions FOR EACH ROW
  WHEN ((OLD.description, OLD.customer_ref, OLD.alt_ref)
        IS DISTINCT FROM (NEW.description, NEW.customer_ref, NEW.alt_ref))
  EXECUTE FUNCTION search_spec_versions_samples();

-- A complaint reason renamed on Setup > Codes.
CREATE FUNCTION search_complaint_reason_renamed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_complaint(ARRAY(
    SELECT id FROM complaints WHERE reason_code = NEW.code));
  RETURN NULL;
END
$$;
CREATE TRIGGER search_updated AFTER UPDATE OF description ON reference_codes FOR EACH ROW
  WHEN (NEW.kind = 'complaint_reason' AND OLD.description IS DISTINCT FROM NEW.description)
  EXECUTE FUNCTION search_complaint_reason_renamed();

-- The records already here.
SELECT search_refresh_trip(ARRAY(SELECT trip_no FROM trips));
SELECT search_refresh_customer_return(ARRAY(SELECT id FROM customer_returns));
SELECT search_refresh_supplier_return(ARRAY(SELECT id FROM supplier_returns));
SELECT search_refresh_sample(ARRAY(SELECT id FROM spec_samples));
SELECT search_refresh_customer_request(ARRAY(SELECT id FROM portal_requests));
SELECT search_refresh_quote_request(ARRAY(SELECT id FROM quote_requests));
SELECT search_refresh_supplier_request(ARRAY(SELECT request_no FROM supplier_requests));
SELECT search_refresh_complaint(ARRAY(SELECT id FROM complaints));
