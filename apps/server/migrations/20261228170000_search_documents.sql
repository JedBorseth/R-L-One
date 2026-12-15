-- What global search (⌘K, `globalSearch`) looks in: one row per record of every kind it finds
-- (packages/domain/src/Search.ts says what each field holds), so a search reads one table.
--
-- How it fits together:
--   search_<kind>_docs      a view per kind, the only definition of that kind's document. The
--                           triggers and the backfill both read it, so they can't disagree.
--   search_refresh_<kind>   brings the documents of some records up to date from the view.
--   search_<table>_changed  a trigger per source table that refreshes every document the
--                           changed row appears in, in the same transaction.
-- No document holds a price, a cost, a total or a free-text note.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Text as it is matched: lower case, no French accents, no inch marks, and "21 × 38" as 21x38.
-- Stored text and the words typed both go through it.
CREATE FUNCTION search_text(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT regexp_replace(
    translate(lower(p_text), '×’àâäáéèêëîïíôöóùûüúçñ"″“”', 'x''aaaaeeeeiiiooouuuucn'),
    '(?<=\d)\s*x\s*(?=\d)', 'x', 'g')
$$;

-- A phone number's digits, so it is found however it is punctuated.
CREATE FUNCTION search_digits(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT regexp_replace(p_text, '\D', '', 'g')
$$;

-- Sixteenths of an inch as a size, the ways people write it: 21 3/8x38x2, 21-3/8x38x2 and
-- 21.375x38x2 (just 21x38x2 when every side is whole). Zero sides are left out.
CREATE FUNCTION search_size(VARIADIC p_sixteenths integer[]) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN bool_and(n % 16 = 0) THEN string_agg((n / 16)::text, 'x' ORDER BY ord)
    ELSE concat_ws(' ',
      string_agg(concat_ws(' ', nullif(n / 16, 0), fraction), 'x' ORDER BY ord),
      string_agg(concat_ws('-', nullif(n / 16, 0), fraction), 'x' ORDER BY ord),
      string_agg(trim_scale(n / 16.0)::text, 'x' ORDER BY ord))
    END
  FROM (
    SELECT n, ord,
           CASE WHEN n % 16 <> 0
             THEN (n % 16) / gcd(n % 16, 16) || '/' || 16 / gcd(n % 16, 16) END AS fraction
    FROM unnest(p_sixteenths) WITH ORDINALITY AS u(n, ord)
    WHERE n > 0
  ) sides
$$;

-- A customer's PO number as a label: "PO 4471", or as it is when it already says PO.
CREATE FUNCTION search_po_label(p_po text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN p_po = '' THEN NULL WHEN p_po ILIKE 'po%' THEN p_po ELSE 'PO ' || p_po END
$$;

CREATE TABLE search_documents (
  kind         text NOT NULL,
  key          text NOT NULL,
  number       text NOT NULL,
  title        text NOT NULL,
  subtitle     text NOT NULL,
  account_code text,
  status       text NOT NULL,
  is_open      boolean NOT NULL,
  doc_date     date,
  -- Higher for newer records: orders those with the same date, or with none.
  seq          bigint NOT NULL,
  -- `number` as it is matched.
  number_key   text NOT NULL GENERATED ALWAYS AS (search_text(number)) STORED,
  -- Another code people type for the record: a quote's number without its letters, a
  -- customer's alternative code. As matched; null when it has none.
  number_alt   text,
  -- Everything searched, as it is matched.
  haystack     text NOT NULL,
  PRIMARY KEY (kind, key)
);

-- Rare words.
-- The small pending list keeps searches from reading a long unsorted tail after a busy spell.
CREATE INDEX search_documents_haystack_idx ON search_documents USING gin (haystack gin_trgm_ops)
  WITH (gin_pending_list_limit = 256);
-- Common words: walks a kind in the order hits are listed and stops at the fifth match.
CREATE INDEX search_documents_newest_idx
  ON search_documents (kind, is_open DESC, doc_date DESC NULLS LAST, seq DESC);
-- A number or code typed whole, or its start.
CREATE INDEX search_documents_number_idx
  ON search_documents (kind, number_key text_pattern_ops);
CREATE INDEX search_documents_number_alt_idx
  ON search_documents (kind, number_alt text_pattern_ops) WHERE number_alt IS NOT NULL;

-- Every job of a part, whatever its status, for the triggers below.
CREATE INDEX works_orders_part_idx ON works_orders (part_id);

-- The documents. Each view has the table's columns, plus `id`: the record's key in its own
-- type, for looking some up. A document made out to an account is titled by the account and a
-- thing (job, quote, spec, part, tool) by what it is.

CREATE VIEW search_customer_docs AS
SELECT c.code AS id, 'customer' AS kind, c.code AS key, c.code AS number, c.name AS title,
       c.city AS subtitle, c.code AS account_code,
       CASE WHEN c.inactive THEN 'inactive' ELSE c.account_type END AS status,
       NOT c.inactive AS is_open, NULL::date AS doc_date,
       extract(epoch FROM c.created_at)::bigint AS seq,
       search_text(nullif(c.alt_code, '')) AS number_alt,
       search_text(concat_ws(' ', c.code, c.name, c.alt_code, c.quote_code, c.city, c.postcode,
                             c.phone, search_digits(c.phone), c.email)) AS haystack
FROM customers c;

CREATE VIEW search_supplier_docs AS
SELECT s.code AS id, 'supplier' AS kind, s.code AS key, s.code AS number, s.name AS title,
       s.city AS subtitle, s.code AS account_code,
       CASE WHEN s.inactive THEN 'inactive' ELSE 'active' END AS status,
       NOT s.inactive AS is_open, NULL::date AS doc_date,
       extract(epoch FROM s.created_at)::bigint AS seq,
       NULL::text AS number_alt,
       search_text(concat_ws(' ', s.code, s.name, s.city, s.phone, search_digits(s.phone),
                             s.email)) AS haystack
FROM suppliers s;

CREATE VIEW search_order_docs AS
SELECT so.order_no AS id, 'order' AS kind, so.order_no::text AS key, so.order_no::text AS number,
       c.name AS title,
       concat_ws(' · ', search_po_label(coalesce(nullif(so.customer_po, ''), l.first_po)),
                 nullif(l.first_description, '')
                   || CASE WHEN l.lines > 1 THEN ' +' || l.lines - 1 || ' more' ELSE '' END)
         AS subtitle,
       so.customer_code AS account_code, so.status, so.status = 'open' AS is_open,
       so.order_date AS doc_date, so.order_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', so.order_no, c.code, c.name, so.customer_po, l.words))
         AS haystack
FROM sales_orders so
JOIN customers c ON c.code = so.customer_code
CROSS JOIN LATERAL (
  SELECT count(*) AS lines,
         (array_agg(sol.description ORDER BY sol.line_no))[1] AS first_description,
         (array_agg(sol.customer_po ORDER BY sol.line_no)
           FILTER (WHERE sol.customer_po <> ''))[1] AS first_po,
         string_agg(concat_ws(' ', sol.customer_po, p.part_no, sol.description, v.customer_ref,
                              v.alt_ref), ' ' ORDER BY sol.line_no) AS words
  FROM sales_order_lines sol
  JOIN parts p ON p.id = sol.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  WHERE sol.order_no = so.order_no
) l;

-- The customer and description are worked out as the job list does (production/rows.ts).
CREATE VIEW search_job_docs AS
SELECT w.wo_no AS id, 'job' AS kind, w.wo_no::text AS key, w.wo_no::text AS number,
       coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '') AS title,
       concat_ws(' · ', c.name, 'Order ' || l.order_no) AS subtitle,
       c.code AS account_code, w.status, w.status IN ('open', 'in_progress') AS is_open,
       w.due_on AS doc_date, w.wo_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', w.wo_no, c.code, c.name, l.order_no, p.part_no, l.description,
                             p.description, v.description, v.customer_ref, v.alt_ref,
                             so.customer_po, l.customer_po)) AS haystack
FROM works_orders w
JOIN parts p ON p.id = w.part_id
LEFT JOIN spec_versions v ON v.id = p.spec_version_id
LEFT JOIN sales_order_lines l ON l.id = w.sales_order_line_id
LEFT JOIN sales_orders so ON so.order_no = l.order_no
LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code);

-- A quote is shown by its reference (CPP0001) and opened by its number (1).
CREATE VIEW search_quote_docs AS
SELECT q.quote_no AS id, 'quote' AS kind, q.quote_no::text AS key, q.reference AS number,
       coalesce(nullif(q.title, ''), q.description) AS title,
       coalesce(c.name, '') AS subtitle, q.customer_code AS account_code, q.status,
       q.status IN ('draft', 'sent') AS is_open, q.quote_date AS doc_date,
       q.quote_no::bigint AS seq, q.quote_no::text AS number_alt,
       search_text(concat_ws(' ', q.reference, q.quote_no, c.code, c.name, q.title,
                             q.description)) AS haystack
FROM quotes q
LEFT JOIN customers c ON c.code = q.customer_code;

CREATE VIEW search_spec_docs AS
SELECT s.spec_no AS id, 'spec' AS kind, s.spec_no::text AS key, s.spec_no::text AS number,
       coalesce(v.description, '') AS title,
       concat_ws(' · ', c.name, nullif(v.customer_ref, '')) AS subtitle,
       s.customer_code AS account_code, coalesce(v.status, '') AS status,
       NOT s.archived AND v.status IS DISTINCT FROM 'dead' AS is_open, NULL::date AS doc_date,
       s.spec_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', s.spec_no, c.code, c.name, v.customer_ref, v.alt_ref,
                             v.description,
                             search_size(v.length_16ths, v.width_16ths, v.depth_16ths),
                             v.die_ref, v.print_ref)) AS haystack
FROM specs s
JOIN customers c ON c.code = s.customer_code
LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version;

CREATE VIEW search_purchase_order_docs AS
SELECT po.po_no AS id, 'purchase_order' AS kind, po.po_no::text AS key, po.po_no::text AS number,
       s.name AS title,
       concat_ws(' · ', nullif(l.first_description, '')
                   || CASE WHEN l.lines > 1 THEN ' +' || l.lines - 1 || ' more' ELSE '' END,
                 'Order ' || po.sales_order_no) AS subtitle,
       po.supplier_code AS account_code, po.status, po.status = 'open' AS is_open,
       po.order_date AS doc_date, po.po_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', po.po_no, s.code, s.name, po.sales_order_no, l.words))
         AS haystack
FROM purchase_orders po
JOIN suppliers s ON s.code = po.supplier_code
CROSS JOIN LATERAL (
  SELECT count(*) AS lines,
         (array_agg(pol.description ORDER BY pol.line_no))[1] AS first_description,
         string_agg(concat_ws(' ', p.part_no, pol.description, pol.supplier_ref), ' '
                    ORDER BY pol.line_no) AS words
  FROM purchase_order_lines pol
  LEFT JOIN parts p ON p.id = pol.part_id
  WHERE pol.po_no = po.po_no
) l;

CREATE VIEW search_despatch_docs AS
SELECT d.despatch_no AS id, 'despatch' AS kind, d.despatch_no::text AS key,
       d.despatch_no::text AS number, c.name AS title,
       concat_ws(' · ', 'Order ' || o.order_nos, search_po_label(o.pos)) AS subtitle,
       d.customer_code AS account_code, d.status, d.status = 'confirmed' AS is_open,
       d.despatch_date AS doc_date, d.despatch_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', d.despatch_no, c.code, c.name, o.order_nos, o.pos, d.haulier))
         AS haystack
FROM despatch_notes d
JOIN customers c ON c.code = d.customer_code
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT so.order_no::text, ', ') AS order_nos,
         string_agg(DISTINCT coalesce(nullif(sol.customer_po, ''), nullif(so.customer_po, '')),
                    ', ') AS pos
  FROM despatch_lines dl
  JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
  JOIN sales_orders so ON so.order_no = sol.order_no
  WHERE dl.despatch_no = d.despatch_no
) o;

-- An invoice for goods of several orders names them, and their POs, only on its lines. A line
-- without its own order number (an imported one) takes it from the order line it bills.
CREATE VIEW search_invoice_docs AS
SELECT i.invoice_no AS id, 'invoice' AS kind, i.invoice_no::text AS key,
       i.invoice_no::text AS number, c.name AS title,
       concat_ws(' · ', CASE WHEN i.type = 'credit_note' THEN 'Credit note' END,
                 'Order ' || coalesce(i.sales_order_no::text, o.order_nos),
                 search_po_label(coalesce(nullif(i.customer_po, ''), o.pos))) AS subtitle,
       i.customer_code AS account_code, i.status, i.status IN ('pending', 'issued') AS is_open,
       i.invoice_date AS doc_date, i.invoice_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', i.invoice_no, c.code, c.name, i.customer_po, i.sales_order_no,
                             o.order_nos, o.pos, i.despatch_no, i.note_no)) AS haystack
FROM invoices i
JOIN customers c ON c.code = i.customer_code
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT coalesce(il.sales_order_no, sol.order_no)::text, ', ') AS order_nos,
         string_agg(DISTINCT nullif(il.customer_po, ''), ', ') AS pos
  FROM invoice_lines il
  LEFT JOIN sales_order_lines sol ON sol.id = il.sales_order_line_id
  WHERE il.invoice_id = i.id
) o;

-- A board part is also found by its sheet size in inches; its number has it in sixteenths.
CREATE VIEW search_part_docs AS
SELECT p.id, 'part' AS kind, p.id::text AS key, p.part_no AS number, p.description AS title,
       coalesce(c.name, '') AS subtitle, p.customer_code AS account_code,
       CASE WHEN p.active THEN 'active' ELSE 'inactive' END AS status, p.active AS is_open,
       NULL::date AS doc_date, p.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', p.part_no, p.description, c.code, c.name,
                             search_size(p.deckle_16ths, p.chop_16ths))) AS haystack
FROM parts p
LEFT JOIN customers c ON c.code = p.customer_code;

CREATE VIEW search_contact_docs AS
SELECT ct.id, 'contact' AS kind, ct.id::text AS key, '' AS number,
       concat_ws(' ', nullif(ct.forename, ''), ct.surname) AS title,
       concat_ws(' · ', c.name, nullif(ct.email, '')) AS subtitle,
       ct.customer_code AS account_code, '' AS status, NOT c.inactive AS is_open,
       NULL::date AS doc_date, ct.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', ct.forename, ct.surname, ct.email, ct.phone, ct.mobile,
                             search_digits(ct.phone), search_digits(ct.mobile), ct.job_title,
                             ct.position, c.code, c.name)) AS haystack
FROM contacts ct
JOIN customers c ON c.code = ct.customer_code;

CREATE VIEW search_supplier_contact_docs AS
SELECT ct.id, 'supplier_contact' AS kind, ct.id::text AS key, '' AS number,
       concat_ws(' ', nullif(ct.forename, ''), ct.surname) AS title,
       concat_ws(' · ', s.name, nullif(ct.email, '')) AS subtitle,
       ct.supplier_code AS account_code, '' AS status, NOT s.inactive AS is_open,
       NULL::date AS doc_date, ct.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', ct.forename, ct.surname, ct.email, ct.phone, ct.mobile,
                             search_digits(ct.phone), search_digits(ct.mobile), ct.job_title,
                             s.code, s.name)) AS haystack
FROM supplier_contacts ct
JOIN suppliers s ON s.code = ct.supplier_code;

CREATE VIEW search_goods_receipt_docs AS
SELECT g.grn_no AS id, 'goods_receipt' AS kind, g.grn_no::text AS key, g.grn_no::text AS number,
       s.name AS title,
       concat_ws(' · ', 'PO ' || g.po_no, 'Advice ' || nullif(g.supplier_advice_no, ''))
         AS subtitle,
       po.supplier_code AS account_code,
       CASE WHEN g.cancelled_at IS NULL THEN '' ELSE 'cancelled' END AS status,
       g.cancelled_at IS NULL AS is_open, g.received_on AS doc_date,
       g.grn_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', g.grn_no, g.po_no, s.code, s.name, g.supplier_advice_no))
         AS haystack
FROM goods_receipts g
JOIN purchase_orders po ON po.po_no = g.po_no
JOIN suppliers s ON s.code = po.supplier_code;

-- Cutting dies and printing plates: `kind` is the tool's own.
CREATE VIEW search_tooling_docs AS
SELECT t.id, t.kind, t.id::text AS key, t.number, t.description AS title,
       concat_ws(' · ', nullif(t.maker, ''), nullif(t.location, '')) AS subtitle,
       NULL::text AS account_code, t.condition AS status, t.condition <> 'retired' AS is_open,
       NULL::date AS doc_date, t.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', t.number, t.description, t.maker, t.location)) AS haystack
FROM tooling t;

-- search_refresh_<kind>(ids), the same for every view. It locks the documents before it reads
-- the records: when two transactions change lines of one order at once, the second waits for
-- the first and then reads both changes. A document that comes out the same is not written.
DO $do$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('customer', 'text'), ('supplier', 'text'), ('order', 'integer'), ('job', 'integer'),
    ('quote', 'integer'), ('spec', 'integer'), ('purchase_order', 'integer'),
    ('despatch', 'integer'), ('invoice', 'integer'), ('part', 'integer'),
    ('contact', 'integer'), ('supplier_contact', 'integer'), ('goods_receipt', 'integer'),
    ('tooling', 'integer')
  ) AS views(name, id_type) LOOP
    EXECUTE format($create$
      CREATE FUNCTION %1$I(p_ids %2$s[]) RETURNS void LANGUAGE plpgsql AS $body$
      BEGIN
        IF p_ids = '{}' THEN RETURN; END IF;
        PERFORM 1 FROM search_documents
        WHERE kind IN (%4$s) AND key = ANY (p_ids::text[])
        ORDER BY kind, key FOR NO KEY UPDATE;

        INSERT INTO search_documents AS d
          (kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
           number_alt, haystack)
        SELECT kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
               number_alt, haystack
        FROM %3$I WHERE id = ANY (p_ids)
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
      'search_refresh_' || v.name, v.id_type, 'search_' || v.name || '_docs',
      CASE v.name WHEN 'tooling' THEN '''die'', ''plate''' ELSE quote_literal(v.name) END);
  END LOOP;
END
$do$;

-- What a change to each table touches. Documents are refreshed in the order `SEARCH_KINDS`
-- lists them, so two transactions lock them in the same order.

-- True when a record's account code changed because the account itself was renamed and the
-- foreign key cascaded: only then is the old code gone. Such a record is left to the
-- account's own trigger, which runs after the cascades and refreshes all its records at once.
CREATE FUNCTION search_customer_renamed(p_old text, p_new text) RETURNS boolean
LANGUAGE sql AS $$
  SELECT p_old <> p_new AND NOT EXISTS (SELECT FROM customers WHERE code = p_old)
$$;
CREATE FUNCTION search_supplier_renamed(p_old text, p_new text) RETURNS boolean
LANGUAGE sql AS $$
  SELECT p_old <> p_new AND NOT EXISTS (SELECT FROM suppliers WHERE code = p_old)
$$;

CREATE FUNCTION search_customers_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.code <> OLD.code) THEN
    DELETE FROM search_documents WHERE kind = 'customer' AND key = OLD.code;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  PERFORM search_refresh_customer(ARRAY[NEW.code]);
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.code, NEW.name) <> (OLD.code, OLD.name) THEN
      PERFORM search_refresh_order(ARRAY(
        SELECT order_no FROM sales_orders WHERE customer_code = NEW.code));
      PERFORM search_refresh_job(ARRAY(
        SELECT w.wo_no
        FROM sales_orders so
        JOIN sales_order_lines l ON l.order_no = so.order_no
        JOIN works_orders w ON w.sales_order_line_id = l.id
        WHERE so.customer_code = NEW.code
        UNION
        SELECT w.wo_no FROM parts p JOIN works_orders w ON w.part_id = p.id
        WHERE p.customer_code = NEW.code));
      PERFORM search_refresh_quote(ARRAY(
        SELECT quote_no FROM quotes WHERE customer_code = NEW.code));
      PERFORM search_refresh_spec(ARRAY(
        SELECT spec_no FROM specs WHERE customer_code = NEW.code));
      PERFORM search_refresh_despatch(ARRAY(
        SELECT despatch_no FROM despatch_notes WHERE customer_code = NEW.code));
      PERFORM search_refresh_invoice(ARRAY(
        SELECT invoice_no FROM invoices WHERE customer_code = NEW.code));
      PERFORM search_refresh_part(ARRAY(
        SELECT id FROM parts WHERE customer_code = NEW.code));
    END IF;
    IF (NEW.code, NEW.name, NEW.inactive) <> (OLD.code, OLD.name, OLD.inactive) THEN
      PERFORM search_refresh_contact(ARRAY(
        SELECT id FROM contacts WHERE customer_code = NEW.code));
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_suppliers_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.code <> OLD.code) THEN
    DELETE FROM search_documents WHERE kind = 'supplier' AND key = OLD.code;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.code, NEW.name) <> (OLD.code, OLD.name) THEN
    PERFORM search_refresh_purchase_order(ARRAY(
      SELECT po_no FROM purchase_orders WHERE supplier_code = NEW.code));
  END IF;
  PERFORM search_refresh_supplier(ARRAY[NEW.code]);
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.code, NEW.name, NEW.inactive) <> (OLD.code, OLD.name, OLD.inactive) THEN
      PERFORM search_refresh_supplier_contact(ARRAY(
        SELECT id FROM supplier_contacts WHERE supplier_code = NEW.code));
    END IF;
    IF (NEW.code, NEW.name) <> (OLD.code, OLD.name) THEN
      PERFORM search_refresh_goods_receipt(ARRAY(
        SELECT g.grn_no FROM purchase_orders po JOIN goods_receipts g ON g.po_no = po.po_no
        WHERE po.supplier_code = NEW.code));
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_sales_orders_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.order_no <> OLD.order_no) THEN
    DELETE FROM search_documents WHERE kind = 'order' AND key = OLD.order_no::text;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  PERFORM search_refresh_order(ARRAY[NEW.order_no]);
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.customer_code, NEW.customer_po) <> (OLD.customer_code, OLD.customer_po) THEN
      PERFORM search_refresh_job(ARRAY(
        SELECT w.wo_no FROM sales_order_lines l
        JOIN works_orders w ON w.sales_order_line_id = l.id
        WHERE l.order_no = NEW.order_no));
    END IF;
    IF NEW.customer_po <> OLD.customer_po THEN
      PERFORM search_refresh_despatch(ARRAY(
        SELECT DISTINCT dl.despatch_no FROM sales_order_lines l
        JOIN despatch_lines dl ON dl.sales_order_line_id = l.id
        WHERE l.order_no = NEW.order_no));
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_sales_order_lines_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Nothing but the order can name a line that is being added or deleted.
  IF TG_OP = 'INSERT' THEN
    PERFORM search_refresh_order(ARRAY[NEW.order_no]);
    RETURN NULL;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM search_refresh_order(ARRAY[OLD.order_no]);
    RETURN NULL;
  END IF;
  PERFORM search_refresh_order(ARRAY[OLD.order_no, NEW.order_no]);
  PERFORM search_refresh_job(ARRAY(
    SELECT wo_no FROM works_orders WHERE sales_order_line_id = NEW.id));
  IF (NEW.order_no, NEW.customer_po) <> (OLD.order_no, OLD.customer_po) THEN
    PERFORM search_refresh_despatch(ARRAY(
      SELECT DISTINCT despatch_no FROM despatch_lines WHERE sales_order_line_id = NEW.id));
  END IF;
  IF NEW.order_no <> OLD.order_no THEN
    PERFORM search_refresh_invoice(ARRAY(
      SELECT DISTINCT i.invoice_no FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
      WHERE il.sales_order_line_id = NEW.id));
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_works_orders_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.wo_no <> OLD.wo_no) THEN
    DELETE FROM search_documents WHERE kind = 'job' AND key = OLD.wo_no::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_job(ARRAY[NEW.wo_no]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_quotes_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.quote_no <> OLD.quote_no) THEN
    DELETE FROM search_documents WHERE kind = 'quote' AND key = OLD.quote_no::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_quote(ARRAY[NEW.quote_no]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_specs_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.spec_no <> OLD.spec_no) THEN
    DELETE FROM search_documents WHERE kind = 'spec' AND key = OLD.spec_no::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_spec(ARRAY[NEW.spec_no]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_spec_versions_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.customer_ref, NEW.alt_ref) <> (OLD.customer_ref, OLD.alt_ref) THEN
      PERFORM search_refresh_order(ARRAY(
        SELECT DISTINCT l.order_no FROM parts p JOIN sales_order_lines l ON l.part_id = p.id
        WHERE p.spec_version_id = NEW.id));
    END IF;
    IF (NEW.customer_ref, NEW.alt_ref, NEW.description)
        <> (OLD.customer_ref, OLD.alt_ref, OLD.description) THEN
      PERFORM search_refresh_job(ARRAY(
        SELECT w.wo_no FROM parts p JOIN works_orders w ON w.part_id = p.id
        WHERE p.spec_version_id = NEW.id));
    END IF;
  END IF;
  PERFORM search_refresh_spec(ARRAY(
    SELECT spec_no FROM specs
    WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.spec_id END,
                 CASE WHEN TG_OP <> 'DELETE' THEN NEW.spec_id END)));
  RETURN NULL;
END
$$;

CREATE FUNCTION search_parts_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.part_no, NEW.spec_version_id) IS DISTINCT FROM (OLD.part_no, OLD.spec_version_id) THEN
      PERFORM search_refresh_order(ARRAY(
        SELECT DISTINCT order_no FROM sales_order_lines WHERE part_id = NEW.id));
    END IF;
    IF (NEW.part_no, NEW.spec_version_id, NEW.description, NEW.customer_code)
        IS DISTINCT FROM
       (OLD.part_no, OLD.spec_version_id, OLD.description, OLD.customer_code) THEN
      PERFORM search_refresh_job(ARRAY(SELECT wo_no FROM works_orders WHERE part_id = NEW.id));
    END IF;
    IF NEW.part_no <> OLD.part_no THEN
      PERFORM search_refresh_purchase_order(ARRAY(
        SELECT DISTINCT po_no FROM purchase_order_lines WHERE part_id = NEW.id));
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.id <> OLD.id) THEN
    DELETE FROM search_documents WHERE kind = 'part' AND key = OLD.id::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_part(ARRAY[NEW.id]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_purchase_orders_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_supplier_renamed(OLD.supplier_code, NEW.supplier_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.po_no <> OLD.po_no) THEN
    DELETE FROM search_documents WHERE kind = 'purchase_order' AND key = OLD.po_no::text;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  PERFORM search_refresh_purchase_order(ARRAY[NEW.po_no]);
  IF TG_OP = 'UPDATE' AND NEW.supplier_code <> OLD.supplier_code THEN
    PERFORM search_refresh_goods_receipt(ARRAY(
      SELECT grn_no FROM goods_receipts WHERE po_no = NEW.po_no));
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_purchase_order_lines_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM search_refresh_purchase_order(ARRAY[OLD.po_no]); END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.po_no <> OLD.po_no) THEN
    PERFORM search_refresh_purchase_order(ARRAY[NEW.po_no]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_despatch_notes_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.despatch_no <> OLD.despatch_no) THEN
    DELETE FROM search_documents WHERE kind = 'despatch' AND key = OLD.despatch_no::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_despatch(ARRAY[NEW.despatch_no]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_despatch_lines_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM search_refresh_despatch(ARRAY[OLD.despatch_no]); END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.despatch_no <> OLD.despatch_no) THEN
    PERFORM search_refresh_despatch(ARRAY[NEW.despatch_no]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_invoices_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.invoice_no <> OLD.invoice_no) THEN
    DELETE FROM search_documents WHERE kind = 'invoice' AND key = OLD.invoice_no::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_invoice(ARRAY[NEW.invoice_no]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_invoice_lines_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM search_refresh_invoice(ARRAY(
    SELECT invoice_no FROM invoices
    WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.invoice_id END,
                 CASE WHEN TG_OP <> 'DELETE' THEN NEW.invoice_id END)));
  RETURN NULL;
END
$$;

CREATE FUNCTION search_contacts_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'contact' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_contact(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_supplier_contacts_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_supplier_renamed(OLD.supplier_code, NEW.supplier_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'supplier_contact' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_supplier_contact(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_goods_receipts_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.grn_no <> OLD.grn_no) THEN
    DELETE FROM search_documents WHERE kind = 'goods_receipt' AND key = OLD.grn_no::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_goods_receipt(ARRAY[NEW.grn_no]); END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_tooling_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.kind <> OLD.kind) THEN
    DELETE FROM search_documents WHERE kind = OLD.kind AND key = OLD.id::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_tooling(ARRAY[NEW.id]); END IF;
  RETURN NULL;
END
$$;

-- Each table's triggers: rows added and deleted, and updates that change a column its
-- documents show. Anything else (quantities sent, received or made, timers, notes, prices)
-- does no work here. A view that shows another column needs it added to this list.
--
-- The names matter: triggers run in name order, and a foreign key's cascade
-- (RI_ConstraintTrigger_...) must run before these.
DO $do$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('customers', ARRAY['code', 'name', 'alt_code', 'quote_code', 'city', 'postcode', 'phone',
                        'email', 'account_type', 'inactive', 'created_at']),
    ('suppliers', ARRAY['code', 'name', 'city', 'phone', 'email', 'inactive', 'created_at']),
    ('sales_orders', ARRAY['order_no', 'customer_code', 'customer_po', 'status', 'order_date']),
    ('sales_order_lines', ARRAY['order_no', 'line_no', 'part_id', 'description', 'customer_po']),
    ('works_orders', ARRAY['wo_no', 'part_id', 'sales_order_line_id', 'status', 'due_on']),
    ('quotes', ARRAY['quote_no', 'quote_code', 'customer_code', 'title', 'description', 'status',
                     'quote_date']),
    ('specs', ARRAY['spec_no', 'customer_code', 'latest_version', 'archived']),
    ('spec_versions', ARRAY['spec_id', 'version_no', 'status', 'customer_ref', 'alt_ref',
                            'description', 'length_16ths', 'width_16ths', 'depth_16ths',
                            'die_ref', 'print_ref']),
    ('parts', ARRAY['part_no', 'description', 'customer_code', 'active', 'spec_version_id',
                    'deckle_16ths', 'chop_16ths']),
    ('purchase_orders', ARRAY['po_no', 'supplier_code', 'sales_order_no', 'status',
                              'order_date']),
    ('purchase_order_lines', ARRAY['po_no', 'line_no', 'part_id', 'description',
                                   'supplier_ref']),
    ('despatch_notes', ARRAY['despatch_no', 'customer_code', 'haulier', 'status',
                             'despatch_date']),
    ('despatch_lines', ARRAY['despatch_no', 'sales_order_line_id']),
    ('invoices', ARRAY['invoice_no', 'type', 'customer_code', 'customer_po', 'sales_order_no',
                       'despatch_no', 'note_no', 'status', 'invoice_date']),
    ('invoice_lines', ARRAY['invoice_id', 'sales_order_line_id', 'sales_order_no',
                            'customer_po']),
    ('contacts', ARRAY['customer_code', 'surname', 'forename', 'email', 'phone', 'mobile',
                       'job_title', 'position']),
    ('supplier_contacts', ARRAY['supplier_code', 'surname', 'forename', 'email', 'phone',
                                'mobile', 'job_title']),
    ('goods_receipts', ARRAY['grn_no', 'po_no', 'supplier_advice_no', 'received_on',
                             'cancelled_at']),
    ('tooling', ARRAY['kind', 'number', 'description', 'maker', 'location', 'condition'])
  ) AS tables(name, columns) LOOP
    EXECUTE format(
      'CREATE TRIGGER search_added_or_deleted AFTER INSERT OR DELETE ON %I
       FOR EACH ROW EXECUTE FUNCTION %I()',
      t.name, 'search_' || t.name || '_changed');
    EXECUTE format(
      'CREATE TRIGGER search_updated AFTER UPDATE OF %2$s ON %1$I
       FOR EACH ROW WHEN ((%3$s) IS DISTINCT FROM (%4$s)) EXECUTE FUNCTION %5$I()',
      t.name,
      (SELECT string_agg(format('%I', c), ', ') FROM unnest(t.columns) c),
      (SELECT string_agg(format('OLD.%I', c), ', ') FROM unnest(t.columns) c),
      (SELECT string_agg(format('NEW.%I', c), ', ') FROM unnest(t.columns) c),
      'search_' || t.name || '_changed');
  END LOOP;
END
$do$;

-- The records already here. The triggers came first and hold their tables' locks, so nothing
-- can be written in between and missed.
DO $do$
DECLARE
  v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['customer', 'supplier', 'order', 'job', 'quote', 'spec',
    'purchase_order', 'despatch', 'invoice', 'part', 'contact', 'supplier_contact',
    'goods_receipt', 'tooling'] LOOP
    EXECUTE format(
      'INSERT INTO search_documents
         (kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
          number_alt, haystack)
       SELECT kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
              number_alt, haystack FROM %I', 'search_' || v || '_docs');
  END LOOP;
END
$do$;

ANALYZE search_documents;
