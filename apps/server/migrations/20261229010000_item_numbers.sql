-- Item numbers (docs/orderline-departures.md, "Item numbers"): the customer's letters and that
-- customer's own count from 1000, so CPP1000, CPP1001 and AWP1000. A new version of an item
-- adds a decimal: CPP1000, then CPP1000.1, then CPP1000.2. A quote takes the number its item
-- will have, so quote CPP1001 becomes item CPP1001 when it is won.

-- The number of one version of an item: version 1 is the bare number. `itemNumber` in
-- packages/domain/src/ItemNumber.ts formats it the same way.
CREATE FUNCTION item_number(item_no text, version_no integer) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT item_no || CASE WHEN version_no > 1 THEN '.' || (version_no - 1)::text ELSE '' END $$;

-- The search index shows items and quotes by these numbers: its views and functions over them
-- come back at the end.
DROP VIEW search_quote_docs, search_spec_docs;
DROP FUNCTION search_refresh_spec(integer[]);

-- The letters were the customer's quote code (exactly three). Items and quotes now share them,
-- and the old item numbers have two to five.
ALTER TABLE customers RENAME COLUMN quote_code TO item_prefix;
ALTER INDEX customers_quote_code_key RENAME TO customers_item_prefix_key;
ALTER TABLE customers
  DROP CONSTRAINT customers_quote_code_check,
  ADD CONSTRAINT customers_item_prefix_check
    CHECK (item_prefix ~ '^[A-Z]{2,5}$' AND item_prefix <> 'XXX'),
  -- The customer's next new number, for a quote or an item entered without one.
  ADD COLUMN next_item_no integer NOT NULL DEFAULT 1000 CHECK (next_item_no >= 1000);

-- `item_no` is how staff, screens, links and RPCs name an item. `spec_no` becomes what it
-- was in OrderlineBOX, kept to look an item up by; items made in RL One have none.
-- Items already here keep the number they have; an import gives them their old item number.
ALTER TABLE specs ADD COLUMN item_no text;
UPDATE specs SET item_no = spec_no::text;
ALTER TABLE specs
  ALTER COLUMN item_no SET NOT NULL,
  ADD CONSTRAINT specs_item_no_key UNIQUE (item_no),
  ADD CONSTRAINT specs_item_no_check CHECK (item_no ~ '^[A-Z0-9][A-Z0-9.-]{0,23}$'),
  ALTER COLUMN spec_no DROP NOT NULL;
DROP INDEX specs_archived_no_idx;
CREATE INDEX specs_archived_id_idx ON specs (archived, id DESC);
DELETE FROM number_sequences WHERE name = 'spec';

-- A finished part is one version of an item and carries its number.
UPDATE parts p SET part_no = item_number(s.item_no, v.version_no)
FROM spec_versions v JOIN specs s ON s.id = v.spec_id
WHERE p.spec_version_id = v.id AND p.kind = 'finished';

-- A quote holds its item's number and version; a requote is the next version. `quote_no`
-- stays the quote's key. `quote_code` is left to the quotes without an item number: XXX
-- while a quote has no customer, and the letters on quotes numbered before this.
ALTER TABLE quotes DROP COLUMN reference;
ALTER TABLE quotes
  ADD COLUMN item_no text CHECK (item_no ~ '^[A-Z0-9][A-Z0-9.-]{0,23}$'),
  ADD COLUMN item_version integer NOT NULL DEFAULT 1 CHECK (item_version > 0);
ALTER TABLE quotes
  ADD COLUMN reference text GENERATED ALWAYS AS (
    CASE
      WHEN item_no IS NOT NULL THEN item_number(item_no, item_version)
      WHEN quote_code IS NULL THEN quote_no::text
      WHEN quote_no < 1000 THEN quote_code || lpad(quote_no::text, 4, '0')
      ELSE quote_code || quote_no::text
    END
  ) STORED;
CREATE UNIQUE INDEX quotes_item_version_key ON quotes (item_no, item_version) WHERE item_no IS NOT NULL;

-- The search index (20261228170000_search_documents.sql): an item is shown and opened by its
-- item number and still found by its OrderlineBOX number. A quote's key is no longer part of
-- its number, so it is searched only where it still shows.
CREATE VIEW search_quote_docs AS
SELECT q.quote_no AS id, 'quote' AS kind, q.quote_no::text AS key, q.reference AS number,
       coalesce(nullif(q.title, ''), q.description) AS title,
       coalesce(c.name, '') AS subtitle, q.customer_code AS account_code, q.status,
       q.status IN ('draft', 'sent') AS is_open, q.quote_date AS doc_date,
       q.quote_no::bigint AS seq, 
       CASE WHEN q.item_no IS NULL THEN q.quote_no::text END AS number_alt,
       search_text(concat_ws(' ', q.reference, CASE WHEN q.item_no IS NULL THEN q.quote_no END,
                             c.code, c.name, q.title,
                             q.description)) AS haystack
FROM quotes q
LEFT JOIN customers c ON c.code = q.customer_code;

CREATE VIEW search_spec_docs AS
SELECT s.item_no AS id, 'spec' AS kind, s.item_no AS key, s.item_no AS number,
       coalesce(v.description, '') AS title,
       concat_ws(' · ', c.name, nullif(v.customer_ref, '')) AS subtitle,
       s.customer_code AS account_code, coalesce(v.status, '') AS status,
       NOT s.archived AND v.status IS DISTINCT FROM 'dead' AS is_open, NULL::date AS doc_date,
       s.id::bigint AS seq, s.spec_no::text AS number_alt,
       search_text(concat_ws(' ', s.item_no,
                             (SELECT string_agg(item_number(s.item_no, x.version_no), ' '
                                                ORDER BY x.version_no)
                              FROM spec_versions x WHERE x.spec_id = s.id AND x.version_no > 1),
                             s.spec_no, c.code, c.name, v.customer_ref, v.alt_ref,
                             v.description,
                             search_size(v.length_16ths, v.width_16ths, v.depth_16ths),
                             v.die_ref, v.print_ref)) AS haystack
FROM specs s
JOIN customers c ON c.code = s.customer_code
LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version;

CREATE FUNCTION search_refresh_spec(p_ids text[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ids = '{}' THEN RETURN; END IF;
  PERFORM 1 FROM search_documents
  WHERE kind IN ('spec') AND key = ANY (p_ids::text[])
  ORDER BY kind, key FOR NO KEY UPDATE;

  INSERT INTO search_documents AS d
    (kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
     number_alt, haystack)
  SELECT kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
         number_alt, haystack
  FROM search_spec_docs WHERE id = ANY (p_ids)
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
$$;

CREATE OR REPLACE FUNCTION search_customers_changed() RETURNS trigger LANGUAGE plpgsql AS $$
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
        SELECT item_no FROM specs WHERE customer_code = NEW.code));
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

CREATE OR REPLACE FUNCTION search_specs_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_customer_renamed(OLD.customer_code, NEW.customer_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.item_no <> OLD.item_no) THEN
    DELETE FROM search_documents WHERE kind = 'spec' AND key = OLD.item_no;
  END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM search_refresh_spec(ARRAY[NEW.item_no]); END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION search_spec_versions_changed() RETURNS trigger LANGUAGE plpgsql AS $$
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
    SELECT item_no FROM specs
    WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.spec_id END,
                 CASE WHEN TG_OP <> 'DELETE' THEN NEW.spec_id END)));
  RETURN NULL;
END
$$;

DROP TRIGGER search_updated ON specs;
CREATE TRIGGER search_updated AFTER UPDATE OF item_no, spec_no, customer_code, latest_version, archived
  ON specs FOR EACH ROW
  WHEN ((OLD.item_no, OLD.spec_no, OLD.customer_code, OLD.latest_version, OLD.archived)
        IS DISTINCT FROM
        (NEW.item_no, NEW.spec_no, NEW.customer_code, NEW.latest_version, NEW.archived))
  EXECUTE FUNCTION search_specs_changed();

DROP TRIGGER search_updated ON quotes;
CREATE TRIGGER search_updated AFTER UPDATE OF quote_no, quote_code, item_no, item_version,
    customer_code, title, description, status, quote_date
  ON quotes FOR EACH ROW
  WHEN ((OLD.quote_no, OLD.quote_code, OLD.item_no, OLD.item_version, OLD.customer_code,
         OLD.title, OLD.description, OLD.status, OLD.quote_date)
        IS DISTINCT FROM
        (NEW.quote_no, NEW.quote_code, NEW.item_no, NEW.item_version, NEW.customer_code,
         NEW.title, NEW.description, NEW.status, NEW.quote_date))
  EXECUTE FUNCTION search_quotes_changed();

DELETE FROM search_documents WHERE kind = 'spec';
INSERT INTO search_documents
  (kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
   number_alt, haystack)
SELECT kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
       number_alt, haystack
FROM search_spec_docs;
