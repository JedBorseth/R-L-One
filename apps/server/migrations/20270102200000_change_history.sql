-- The record of changes (docs/change-history.md): who changed which record, when, and what
-- each changed field was before and after.
--
-- A trigger on each business table writes one row per inserted, updated or deleted row, so
-- every write path is covered: RPC handlers, the importer, the seed, and hand-run SQL.
-- The server names the signed-in member of staff for the transaction with
-- `set_config('rlone.user_id', <auth_user id>, true)` (apps/server/src/Authentication.ts);
-- the importer and seed set it for their whole connection.

CREATE TABLE change_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The transaction's time, so everything one save changed shares it.
  at timestamptz NOT NULL DEFAULT now(),
  -- An auth_user id, or null when nobody was named (a customer's order-status link, SQL run
  -- by hand). Not a foreign key: history outlives the people in it.
  actor text,
  table_name text NOT NULL,
  -- The row's primary key; a key of several columns is joined with '/'.
  record_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  -- The record whose History shows this row: a sales order for one of its lines, the
  -- customer for a contact, the row itself for a record of its own.
  root_table text NOT NULL,
  root_id text NOT NULL,
  -- Something to call a child row by (a line number, a contact's name), when it has one.
  label text,
  -- {"column": [old, new]}: only changed columns on update, every filled-in one on insert
  -- (old null) and delete (new null). Large values and bytea are {"omitted": <md5>}.
  changes jsonb NOT NULL DEFAULT '{}'
);

-- A record's history, newest first, a page at a time (keyset on id).
CREATE INDEX change_history_root_idx ON change_history (root_table, root_id, id DESC);
-- A row's own history: renames, and finding the record a deleted child belonged to.
CREATE INDEX change_history_record_idx ON change_history (table_name, record_id, id DESC);
-- For clearing old history should it ever be wanted; tiny, as rows arrive in time order.
CREATE INDEX change_history_at_idx ON change_history USING brin (at);

-- Which tables are recorded, and which record each table's rows belong to.
CREATE TABLE change_history_tables (
  table_name text PRIMARY KEY,
  -- Null: the row is a record of its own.
  root_table text,
  -- The column naming the root record, or an expression over $1 (the row as jsonb).
  root_expr text,
  -- The column whose value names a child row in History (line_no, surname, ...).
  label_column text,
  CHECK ((root_table IS NULL) = (root_expr IS NULL))
);

-- A value as History keeps it: large ones (quote results, documents) by hash only, so their
-- changes show without filling the table.
CREATE FUNCTION change_history_value(value jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN octet_length(value::text) > 2000
    THEN jsonb_build_object('omitted', md5(value::text)) ELSE value END
$$;

-- The row trigger. Its arguments, worked out by `track_change_history`:
--   0  the primary key columns, comma separated
--   1  the root table ('' for the row itself)
--   2  the root column or expression
--   3  the label column ('' for none)
--   4  columns left out (timestamps, generated columns, idempotency keys)
--   5  columns recorded by hash only (bytea)
CREATE FUNCTION record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pk text[] := string_to_array(TG_ARGV[0], ',');
  root_tbl text := TG_ARGV[1];
  root_expr text := TG_ARGV[2];
  label_col text := TG_ARGV[3];
  skipped text[] := coalesce(string_to_array(nullif(TG_ARGV[4], ''), ','), '{}');
  hashed text[] := coalesce(string_to_array(nullif(TG_ARGV[5], ''), ','), '{}');
  old_full jsonb;
  new_full jsonb;
  full_row jsonb;
  old_row jsonb;
  new_row jsonb;
  diff jsonb;
  rec_id text;
  old_rec_id text;
  r_id text;
  col text;
  brief boolean := coalesce(current_setting('rlone.history_brief', true), '') = 'on';
BEGIN
  IF TG_OP <> 'INSERT' THEN old_full := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_full := to_jsonb(NEW); END IF;
  full_row := coalesce(new_full, old_full);

  SELECT string_agg(coalesce(full_row ->> c, ''), '/' ORDER BY n) INTO rec_id
  FROM unnest(pk) WITH ORDINALITY AS u(c, n);

  old_row := old_full - skipped;
  new_row := new_full - skipped;
  FOREACH col IN ARRAY hashed LOOP
    IF old_row ? col AND old_row -> col <> 'null' THEN
      old_row := jsonb_set(old_row, ARRAY[col], jsonb_build_object('omitted', md5(old_row ->> col)));
    END IF;
    IF new_row ? col AND new_row -> col <> 'null' THEN
      new_row := jsonb_set(new_row, ARRAY[col], jsonb_build_object('omitted', md5(new_row ->> col)));
    END IF;
  END LOOP;

  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(n.key, jsonb_build_array(
             change_history_value(old_row -> n.key), change_history_value(n.value)))
    INTO diff
    FROM jsonb_each(new_row) n
    WHERE n.value IS DISTINCT FROM old_row -> n.key;
    IF diff IS NULL THEN RETURN NULL; END IF;
  ELSIF brief THEN
    -- The importer and the seed: that they made or removed the row, not every field of it.
    diff := '{}';
  ELSE
    SELECT coalesce(jsonb_object_agg(n.key, CASE WHEN TG_OP = 'INSERT'
             THEN jsonb_build_array(NULL, change_history_value(n.value))
             ELSE jsonb_build_array(change_history_value(n.value), NULL) END), '{}')
    INTO diff
    FROM jsonb_each(coalesce(new_row, old_row)) n
    -- Blank defaults say nothing about a new or removed row.
    WHERE n.value NOT IN ('null', '""', '[]', 'false');
  END IF;

  IF root_tbl = '' THEN
    root_tbl := TG_TABLE_NAME;
    r_id := rec_id;
  ELSIF root_expr ~ '^[a-z_][a-z0-9_]*$' THEN
    r_id := full_row ->> root_expr;
  ELSE
    EXECUTE format('SELECT (%s)::text', root_expr) INTO r_id USING full_row;
  END IF;
  IF r_id IS NULL THEN
    -- The record it belonged to is already gone (a cascade): keep it with its earlier rows.
    SELECT h.root_table, h.root_id INTO root_tbl, r_id FROM change_history h
    WHERE h.table_name = TG_TABLE_NAME AND h.record_id = rec_id
    ORDER BY h.id DESC LIMIT 1;
    IF r_id IS NULL THEN
      root_tbl := TG_TABLE_NAME;
      r_id := rec_id;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT string_agg(coalesce(old_full ->> c, ''), '/' ORDER BY n) INTO old_rec_id
    FROM unnest(pk) WITH ORDINALITY AS u(c, n);
    IF old_rec_id <> rec_id THEN
      -- A renamed key (a customer's new code): its history follows it.
      UPDATE change_history SET record_id = rec_id
      WHERE table_name = TG_TABLE_NAME AND record_id = old_rec_id;
      UPDATE change_history SET root_id = rec_id
      WHERE root_table = TG_TABLE_NAME AND root_id = old_rec_id;
    END IF;
  END IF;

  INSERT INTO change_history (actor, table_name, record_id, action, root_table, root_id, label, changes)
  VALUES (
    nullif(current_setting('rlone.user_id', true), ''),
    TG_TABLE_NAME, rec_id, lower(TG_OP), root_tbl, r_id,
    CASE WHEN label_col = '' THEN NULL ELSE full_row ->> label_col END,
    diff
  );
  RETURN NULL;
END $$;

-- (Re)creates the `change_history` trigger on every table in `change_history_tables`, working
-- out each one's key and which columns to leave out. Run it after adding a table:
--   SELECT record_history('my_table');                              -- a record of its own
--   SELECT record_history('my_lines', 'my_table', 'my_table_id', 'line_no');  -- a child
CREATE FUNCTION track_change_history() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  t record;
  pk text;
  skipped text;
  hashed text;
BEGIN
  FOR t IN SELECT h.*, to_regclass(h.table_name) AS rel FROM change_history_tables h LOOP
    IF t.rel IS NULL THEN
      RAISE EXCEPTION 'change_history_tables names % but there is no such table', t.table_name;
    END IF;
    SELECT string_agg(a.attname, ',' ORDER BY array_position(i.indkey::int2[], a.attnum))
    INTO pk
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
    WHERE i.indrelid = t.rel AND i.indisprimary;
    IF pk IS NULL THEN
      RAISE EXCEPTION 'History needs a primary key on %', t.table_name;
    END IF;
    SELECT string_agg(a.attname, ',') FILTER (
             WHERE a.attgenerated <> ''
                OR a.attname IN ('created_at', 'updated_at', 'updated_by', 'idempotency_key')
                OR a.atttypid = 'tsvector'::regtype),
           string_agg(a.attname, ',') FILTER (WHERE a.atttypid = 'bytea'::regtype)
    INTO skipped, hashed
    FROM pg_attribute a
    WHERE a.attrelid = t.rel AND a.attnum > 0 AND NOT a.attisdropped;
    EXECUTE format('DROP TRIGGER IF EXISTS change_history ON %s', t.rel);
    EXECUTE format(
      'CREATE TRIGGER change_history AFTER INSERT OR UPDATE OR DELETE ON %s
       FOR EACH ROW EXECUTE FUNCTION record_change(%L, %L, %L, %L, %L, %L)',
      t.rel, pk, coalesce(t.root_table, ''), coalesce(t.root_expr, ''),
      coalesce(t.label_column, ''), coalesce(skipped, ''), coalesce(hashed, ''));
  END LOOP;
END $$;

-- Records changes to `tbl`, as a record of its own or as part of `root_table`'s record.
CREATE FUNCTION record_history(
  tbl text, root_table text DEFAULT NULL, root_expr text DEFAULT NULL, label_column text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO change_history_tables (table_name, root_table, root_expr, label_column)
  VALUES (tbl, root_table, root_expr, label_column)
  ON CONFLICT (table_name) DO UPDATE
    SET root_table = EXCLUDED.root_table, root_expr = EXCLUDED.root_expr,
        label_column = EXCLUDED.label_column;
  PERFORM track_change_history();
END $$;

INSERT INTO change_history_tables (table_name, root_table, root_expr, label_column) VALUES
  -- Customers
  ('customers', NULL, NULL, NULL),
  ('contacts', 'customers', 'customer_code', 'surname'),
  ('delivery_addresses', 'customers', 'customer_code', 'name'),
  ('customer_prices', 'customers', 'customer_code', 'customer_part_no'),
  ('customer_price_bands', 'customers',
   '(SELECT customer_code FROM customer_prices WHERE id = ($1->>''customer_price_id'')::int)',
   'from_qty'),
  ('credit_overrides', 'customers', 'customer_code', 'kind'),
  -- Suppliers
  ('suppliers', NULL, NULL, NULL),
  ('supplier_contacts', 'suppliers', 'supplier_code', 'surname'),
  ('supplier_addresses', 'suppliers', 'supplier_code', 'name'),
  ('supplier_materials', 'suppliers', 'supplier_code', 'supplier_ref'),
  ('supplier_material_price_bands', 'suppliers',
   '(SELECT supplier_code FROM supplier_materials WHERE id = ($1->>''supplier_material_id'')::int)',
   'band_no'),
  ('supplier_part_prices', 'suppliers', 'supplier_code', 'supplier_ref'),
  -- Specs: versions and what hangs off a version belong to the spec.
  ('specs', NULL, NULL, NULL),
  ('spec_versions', 'specs', 'spec_id', 'version_no'),
  ('spec_qty_breaks', 'specs',
   '(SELECT spec_id FROM spec_versions WHERE id = ($1->>''spec_version_id'')::int)', 'quantity'),
  ('spec_route_ops', 'specs',
   '(SELECT spec_id FROM spec_versions WHERE id = ($1->>''spec_version_id'')::int)', 'machine_code'),
  ('spec_components', 'specs',
   '(SELECT spec_id FROM spec_versions WHERE id = ($1->>''spec_version_id'')::int)', 'seq'),
  ('spec_charges', 'specs',
   '(SELECT spec_id FROM spec_versions WHERE id = ($1->>''spec_version_id'')::int)', 'description'),
  ('spec_samples', 'specs', 'spec_id', 'sample_no'),
  ('spec_documents', 'specs', 'spec_id', 'reference'),
  -- Quotes
  ('quotes', NULL, NULL, NULL),
  ('quote_breaks', 'quotes', 'quote_id', 'quantity'),
  -- Sales orders
  ('sales_orders', NULL, NULL, NULL),
  ('sales_order_lines', 'sales_orders', 'order_no', 'line_no'),
  ('sales_order_charges', 'sales_orders', 'order_no', 'description'),
  ('sales_order_notes', 'sales_orders', 'order_no', NULL),
  ('sales_order_call_offs', 'sales_orders',
   '(SELECT order_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)', 'seq'),
  -- Jobs and what is booked against them
  ('works_orders', NULL, NULL, NULL),
  ('job_operations', 'works_orders', 'wo_no', 'seq'),
  ('production_bookings', 'works_orders',
   '(SELECT wo_no FROM job_operations WHERE id = ($1->>''job_operation_id'')::int)', NULL),
  ('job_receipts', 'works_orders', 'wo_no', NULL),
  ('material_issues', 'works_orders', 'wo_no', NULL),
  ('kit_job_components', 'works_orders', 'kit_wo_no', 'seq'),
  -- Purchase orders
  ('purchase_orders', NULL, NULL, NULL),
  ('purchase_order_lines', 'purchase_orders', 'po_no', 'line_no'),
  -- Despatches
  ('despatch_notes', NULL, NULL, NULL),
  ('despatch_lines', 'despatch_notes', 'despatch_no', NULL),
  ('despatch_pallets', 'despatch_notes',
   '(SELECT despatch_no FROM despatch_lines WHERE id = ($1->>''despatch_line_id'')::int)',
   'pallet_id'),
  ('despatch_proofs', 'despatch_notes', 'despatch_no', NULL),
  -- Invoices and credit notes
  ('invoices', NULL, NULL, NULL),
  ('invoice_lines', 'invoices', 'invoice_id', 'line_no'),
  -- Stock
  ('pallets', NULL, NULL, NULL),
  ('parts', NULL, NULL, NULL),
  ('tooling', NULL, NULL, NULL),
  -- Setup and code tables
  ('reference_codes', NULL, NULL, NULL),
  ('company_settings', NULL, NULL, NULL),
  ('system_parameters', NULL, NULL, NULL),
  ('quoting_settings', NULL, NULL, NULL),
  ('quoting_rates', NULL, NULL, NULL),
  ('planning_settings', NULL, NULL, NULL),
  ('transport_settings', NULL, NULL, NULL),
  ('freight_settings', NULL, NULL, NULL),
  ('machines', NULL, NULL, NULL),
  ('machine_alternates', 'machines', 'machine_code', 'position'),
  ('flutes', NULL, NULL, NULL),
  ('styles', NULL, NULL, NULL),
  ('style_components', 'styles', 'style_id', 'component_no'),
  ('style_route_ops', 'styles', 'style_id', 'seq'),
  ('materials', NULL, NULL, NULL),
  ('board_price_books', NULL, NULL, NULL),
  ('outside_process_contracts', NULL, NULL, NULL),
  ('delivery_post_codes', NULL, NULL, NULL),
  ('drivers', NULL, NULL, NULL),
  ('trucks', NULL, NULL, NULL),
  ('calendar_days', NULL, NULL, NULL),
  ('working_week_days', NULL, NULL, NULL),
  ('accounting_years', NULL, NULL, NULL),
  ('accounting_periods', NULL, NULL, NULL);

SELECT track_change_history();

-- History is not in the live change feed: every row of it is written by a change to a table
-- that is, in the same transaction, so a screen showing History already hears about it, and a
-- statement trigger here would run once for every recorded row.
CREATE OR REPLACE FUNCTION live_changes_ignores(table_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT table_name IN (
    'live_changes', '__alchemy_migrations', 'auth_account', 'auth_session',
    'auth_verification', 'orderline_import_keys', 'search_documents',
    'change_history', 'change_history_tables'
  )
$$;

SELECT track_live_changes();
