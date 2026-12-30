-- History covers the saves that kept none (docs/change-history.md): supplier quote requests,
-- item flags, rolls, inks, trips' stops, the delivery board, crews, daily tasks, price increases
-- and the rest of the Setup lists. The Setup screens and shared boards show theirs under
-- History too, those that were already recorded included.
--
-- What the recorder learns here:
--   * a row deleted and inserted again by one save is one change, or none;
--   * a row can be known by other columns than its primary key (`identity_columns`), for one that
--     is numbered again when others move;
--   * a label can be an expression over `$1`, as a root can, to name a row by what it points at;
--   * a JSON column kept in full keeps, on a change, only the parts that differ;
--   * a row moved to another record shows in the History of the one it left as well.
ALTER TABLE change_history_tables
  ADD COLUMN identity_columns text[] NOT NULL DEFAULT '{}';

-- What a Setup screen's History reads: its tables' changes, newest first.
CREATE INDEX change_history_table_idx ON change_history (table_name, id DESC);

-- Writes one entry in the name of whoever the transaction says is saving. The recorder's, and
-- called by a save for a change no one row shows (a trip's new order).
CREATE FUNCTION note_change(
  of_table text, rec_id text, what text, root_tbl text, r_id text, row_label text, diff jsonb
) RETURNS void LANGUAGE sql AS $$
  INSERT INTO change_history
    (actor, via_ai, table_name, record_id, action, root_table, root_id, label, changes)
  VALUES (
    nullif(current_setting('rlone.user_id', true), ''),
    coalesce(current_setting('rlone.via_ai', true), '') = 'on',
    of_table, rec_id, what, root_tbl, r_id, row_label, diff
  )
$$;

-- [before, after] with only what differs: an object's keys that changed, and of a list the
-- entries the other doesn't have (all of it when they only changed places).
CREATE FUNCTION jsonb_changed(was jsonb, became jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  k text;
  pair jsonb;
  a jsonb := '{}';
  b jsonb := '{}';
BEGIN
  IF jsonb_typeof(was) = 'object' AND jsonb_typeof(became) = 'object' THEN
    FOR k IN SELECT jsonb_object_keys(was || became) LOOP
      IF was -> k IS NOT DISTINCT FROM became -> k THEN CONTINUE; END IF;
      pair := jsonb_changed(was -> k, became -> k);
      IF was ? k THEN a := a || jsonb_build_object(k, pair -> 0); END IF;
      IF became ? k THEN b := b || jsonb_build_object(k, pair -> 1); END IF;
    END LOOP;
    RETURN jsonb_build_array(a, b);
  END IF;
  IF jsonb_typeof(was) = 'array' AND jsonb_typeof(became) = 'array' THEN
    SELECT coalesce(jsonb_agg(e ORDER BY n), '[]') INTO a
    FROM jsonb_array_elements(was) WITH ORDINALITY AS x (e, n)
    WHERE e NOT IN (SELECT jsonb_array_elements(became));
    SELECT coalesce(jsonb_agg(e ORDER BY n), '[]') INTO b
    FROM jsonb_array_elements(became) WITH ORDINALITY AS x (e, n)
    WHERE e NOT IN (SELECT jsonb_array_elements(was));
    IF a <> '[]' OR b <> '[]' THEN RETURN jsonb_build_array(a, b); END IF;
  END IF;
  RETURN jsonb_build_array(was, became);
END $$;

-- As before, with the above.
CREATE OR REPLACE FUNCTION record_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  pk text[] := string_to_array(TG_ARGV[0], ',');
  root_tbl text := TG_ARGV[1];
  root_expr text := TG_ARGV[2];
  label_col text := TG_ARGV[3];
  skipped text[] := coalesce(string_to_array(nullif(TG_ARGV[4], ''), ','), '{}');
  hashed text[] := coalesce(string_to_array(nullif(TG_ARGV[5], ''), ','), '{}');
  whole text[] := coalesce(string_to_array(nullif(TG_ARGV[6], ''), ','), '{}');
  root text[];
  row_label text;
  was_root text;
  was record;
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
    SELECT jsonb_object_agg(n.key, CASE WHEN n.key = ANY (whole)
             THEN jsonb_changed(old_row -> n.key, n.value)
             ELSE jsonb_build_array(
               change_history_value(old_row -> n.key), change_history_value(n.value)) END)
    INTO diff
    FROM jsonb_each(new_row) n
    WHERE n.value IS DISTINCT FROM old_row -> n.key;
    IF diff IS NULL THEN RETURN NULL; END IF;
  ELSIF brief THEN
    -- The importer and the seed: that they made or removed the row, not every field of it.
    diff := '{}';
  ELSE
    SELECT coalesce(jsonb_object_agg(n.key, CASE WHEN TG_OP = 'INSERT'
             THEN jsonb_build_array(NULL, n.kept) ELSE jsonb_build_array(n.kept, NULL) END), '{}')
    INTO diff
    FROM (SELECT e.key, e.value,
                 CASE WHEN e.key = ANY (whole) THEN e.value
                      ELSE change_history_value(e.value) END AS kept
          FROM jsonb_each(coalesce(new_row, old_row)) e) n
    -- Blank defaults say nothing about a new or removed row.
    WHERE n.value NOT IN ('null', '""', '[]', 'false');
  END IF;

  IF root_tbl = '' THEN
    root_tbl := TG_TABLE_NAME;
    r_id := rec_id;
  ELSIF root_tbl = '*' THEN
    -- It may belong to any of several kinds of record: the expression says which, and its id.
    EXECUTE format('SELECT (%s)::text[]', root_expr) INTO root USING full_row;
    root_tbl := root[1];
    r_id := root[2];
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

  IF label_col ~ '^[a-z_][a-z0-9_]*$' THEN
    row_label := full_row ->> label_col;
  ELSIF label_col <> '' THEN
    EXECUTE format('SELECT (%s)::text', label_col) INTO row_label USING full_row;
    IF row_label IS NULL AND TG_OP = 'DELETE' THEN
      -- What named it went first (a flag deleted takes itself off every item).
      SELECT h.label INTO row_label FROM change_history h
      WHERE h.table_name = TG_TABLE_NAME AND h.record_id = rec_id
      ORDER BY h.id DESC LIMIT 1;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM set_config('rlone.history_deleted', 'on', true);
  ELSIF TG_OP = 'INSERT' AND NOT brief
        AND current_setting('rlone.history_deleted', true) = 'on' THEN
    -- Many saves delete a record's rows and insert them again. A row put back in the same
    -- transaction is a change to it, or none at all. Only looked for once something is deleted.
    SELECT h.id, h.at, h.action, h.changes INTO was FROM change_history h
    WHERE h.table_name = TG_TABLE_NAME AND h.record_id = rec_id
    ORDER BY h.id DESC LIMIT 1;
    IF was.action = 'delete' AND was.at = now() THEN
      DELETE FROM change_history WHERE id = was.id;
      SELECT jsonb_object_agg(k, CASE WHEN k = ANY (whole)
               THEN jsonb_changed(was.changes -> k -> 0, diff -> k -> 1)
               ELSE jsonb_build_array(was.changes -> k -> 0, diff -> k -> 1) END)
      INTO diff
      FROM (SELECT jsonb_object_keys(was.changes) UNION SELECT jsonb_object_keys(diff)) AS keys (k)
      WHERE was.changes -> k -> 0 IS DISTINCT FROM diff -> k -> 1;
      IF diff IS NULL THEN RETURN NULL; END IF;
      PERFORM note_change(TG_TABLE_NAME, rec_id, 'update', root_tbl, r_id, row_label, diff);
      RETURN NULL;
    END IF;
  END IF;

  -- As `note_change` does, without the call: this is every row of a bulk save.
  INSERT INTO change_history
    (actor, via_ai, table_name, record_id, action, root_table, root_id, label, changes)
  VALUES (
    nullif(current_setting('rlone.user_id', true), ''),
    coalesce(current_setting('rlone.via_ai', true), '') = 'on',
    TG_TABLE_NAME, rec_id, lower(TG_OP), root_tbl, r_id, row_label, diff
  );

  IF TG_OP = 'UPDATE' AND TG_ARGV[1] NOT IN ('', '*') AND root_expr !~ '^[a-z_][a-z0-9_]*$' THEN
    -- Moved to another record (a stop to another trip): the one it left says so too. A record
    -- named by a plain column is not: that changes when the record itself is renamed.
    EXECUTE format('SELECT (%s)::text', root_expr) INTO was_root USING old_full;
    IF was_root <> r_id THEN
      PERFORM note_change(TG_TABLE_NAME, rec_id, 'update', root_tbl, was_root, row_label, diff);
    END IF;
  END IF;
  RETURN NULL;
END $function$;

-- As before, with each table's own identity.
CREATE OR REPLACE FUNCTION track_change_history() RETURNS void LANGUAGE plpgsql AS $$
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
    IF t.identity_columns <> '{}' THEN pk := array_to_string(t.identity_columns, ','); END IF;
    IF pk IS NULL THEN
      RAISE EXCEPTION 'History needs a primary key on %', t.table_name;
    END IF;
    SELECT string_agg(a.attname, ',') FILTER (
             WHERE a.attgenerated <> ''
                OR a.attname IN ('created_at', 'updated_at', 'updated_by', 'idempotency_key')
                OR a.attname = ANY (t.skipped_columns)
                OR a.atttypid = 'tsvector'::regtype),
           string_agg(a.attname, ',') FILTER (WHERE a.atttypid = 'bytea'::regtype)
    INTO skipped, hashed
    FROM pg_attribute a
    WHERE a.attrelid = t.rel AND a.attnum > 0 AND NOT a.attisdropped;
    EXECUTE format('DROP TRIGGER IF EXISTS change_history ON %s', t.rel);
    EXECUTE format(
      'CREATE TRIGGER change_history AFTER INSERT OR UPDATE OR DELETE ON %s
       FOR EACH ROW EXECUTE FUNCTION record_change(%L, %L, %L, %L, %L, %L, %L)',
      t.rel, pk, coalesce(t.root_table, ''), coalesce(t.root_expr, ''),
      coalesce(t.label_column, ''), coalesce(skipped, ''), coalesce(hashed, ''),
      array_to_string(t.whole_columns, ','));
  END LOOP;
END $$;

-- Left out (`skipped_columns`): what the entry's label or its record already says, positions,
-- and who and when.
INSERT INTO change_history_tables
  (table_name, root_table, root_expr, label_column, skipped_columns, whole_columns,
   identity_columns) VALUES
  -- Requests for prices from suppliers
  ('supplier_requests', NULL, NULL, NULL, '{request_no,created_by,sent_by}', '{}', '{}'),
  ('supplier_request_items', 'supplier_requests',
   'request_no',
   'seq',
   '{request_no,seq}', '{}', '{}'),
  ('supplier_request_breaks', 'supplier_requests',
   'request_no',
   'quantity',
   '{request_no,seq}', '{}', '{}'),
  -- Items
  ('spec_flags', 'specs',
   'spec_id',
   '(SELECT name FROM item_flags WHERE id = ($1->>''flag_id'')::int)',
   '{spec_id,flag_id}', '{}', '{}'),
  ('item_run_notes', 'specs',
   'spec_id',
   'machine_code',
   '{id,spec_id,written_by,written_at}', '{}', '{}'),
  -- Jobs, dies and plates, stock
  ('job_rolls', 'works_orders', 'wo_no', 'pallet_id', '{id,wo_no,material_issue_id}', '{}', '{}'),
  ('job_rack_trim', 'works_orders', 'wo_no', 'po_ref', '{id,wo_no,created_by}', '{}', '{}'),
  ('plate_inks', 'tooling', 'tooling_id', 'colour', '{tooling_id,colour}', '{}', '{}'),
  ('tooling_repairs', 'tooling',
   'tooling_id',
   NULL,
   '{id,tooling_id,flagged_by,repaired_by}', '{}', '{}'),
  ('ink_parts', 'parts', 'part_id', NULL, '{part_id}', '{}', '{}'),
  ('empty_pallet_sizes', 'parts', 'part_id', 'pallet_type_code', '{part_id}', '{}', '{}'),
  -- Suppliers
  ('roll_supplier_rules', 'suppliers',
   'supplier_code',
   'supplier_code',
   '{supplier_code}', '{}', '{}'),
  ('board_supplier_rules', 'suppliers',
   'supplier_code',
   '(SELECT grade || '' from '' || ($1->>''supplier_code'') FROM materials WHERE id = ($1->>''material_id'')::int)',
   '{id,material_id,supplier_code}', '{}', '{}'),
  ('supplier_sheet_limits', 'suppliers',
   'supplier_code',
   'supplier_code',
   '{supplier_code}', '{}', '{}'),
  ('supplier_price_changes', 'suppliers',
   'supplier_code',
   'effective_date',
   '{id,supplier_code,created_by}', '{}', '{}'),
  -- A delivery's place on the delivery board belongs to its order.
  ('delivery_board_places', 'sales_orders',
   '(SELECT order_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '(SELECT line_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '{sales_order_line_id,sort_order}', '{}', '{}'),
  ('delivery_board_appointments', 'sales_orders',
   '(SELECT order_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '(SELECT line_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '{sales_order_line_id}', '{}', '{}'),
  ('delivery_board_card_tags', 'sales_orders',
   '(SELECT order_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '(SELECT name FROM delivery_board_tags WHERE id = ($1->>''tag_id'')::int)',
   '{sales_order_line_id,tag_id}', '{}', '{}'),
  ('delivery_problem_resolutions', 'despatch_notes',
   'despatch_no',
   NULL,
   '{despatch_no,resolved_by,resolved_at}', '{}', '{}'),
  -- Trips. Their order (`seq`) is left out: changing it renumbers every stop, so the save
  -- notes the new order once, on the trip (`tripOrder.ts`). A stop is known by its BOL, not by
  -- its place.
  ('trip_stops', 'trips',
   'trip_no',
   'despatch_no',
   '{trip_no,despatch_no,seq}', '{}', '{trip_no,despatch_no}'),
  ('trip_order_lines', 'trips',
   'trip_no',
   '(SELECT order_no || ''/'' || line_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '{trip_no,sales_order_line_id,seq,planned_at}', '{}', '{}'),
  ('trip_collections', 'trips',
   'trip_no',
   '(SELECT po_no || ''/'' || line_no FROM purchase_order_lines WHERE id = ($1->>''purchase_order_line_id'')::int)',
   '{trip_no,purchase_order_line_id,pickup_id,seq,planned_at}', '{}', '{}'),
  ('trip_collection_pallets', 'trips',
   'trip_no',
   'pallet_type_code',
   '{trip_no,purchase_order_line_id}', '{}', '{}'),
  ('trip_pickups', 'trips',
   '($1->>''trip_no'')',
   'coalesce(nullif($1->>''description'', ''''), $1->>''supplier_code'')',
   '{id,seq,sort_order,latitude,longitude,created_by,done_by}', '{}', '{}'),
  ('trip_pickup_lines', 'trips',
   '(SELECT trip_no FROM trip_pickups WHERE id = ($1->>''pickup_id'')::int)',
   '(SELECT po_no || ''/'' || line_no FROM purchase_order_lines WHERE id = ($1->>''purchase_order_line_id'')::int)',
   '{pickup_id,purchase_order_line_id,seq}', '{}', '{}'),
  -- Setup screens and shared boards (`HISTORY_AREAS`)
  ('item_flags', NULL, NULL, 'name', '{id}', '{}', '{}'),
  ('item_type_flags', NULL,
   NULL,
   '(SELECT name FROM item_flags WHERE id = ($1->>''flag_id'')::int) || '' on '' || ($1->>''item_type'')',
   '{item_type,flag_id}', '{}', '{}'),
  ('roll_grades', NULL, NULL, 'code', '{id}', '{}', '{}'),
  ('roll_grade_widths', 'roll_grades',
   'grade_id',
   '(SELECT code || '' '' FROM roll_grades WHERE id = ($1->>''grade_id'')::int) || ($1->>''width_in'')::float8 || ''"''',
   '{grade_id,width_in}', '{}', '{}'),
  ('die_types', NULL, NULL, 'name', '{code,sort_order}', '{}', '{}'),
  ('sheet_size_settings', NULL, NULL, NULL, '{id}', '{}', '{}'),
  ('floor_problem_machines', 'machines',
   'machine_code',
   'machine_code',
   '{machine_code,turned_on_by,turned_on_at}', '{}', '{}'),
  ('sheet_request_machines', 'machines',
   'machine_code',
   'machine_code',
   '{machine_code,turned_on_by,turned_on_at}', '{}', '{}'),
  ('floor_problem_recipients', NULL,
   NULL,
   'replace($1->>''problem_type'', ''_'', '' '') || '': '' || coalesce($1->>''role'', (SELECT name FROM auth_user WHERE id = $1->>''user_id''))',
   '{id,problem_type,user_id,role}', '{}', '{problem_type,user_id,role}'),
  ('operator_accounts', NULL,
   NULL,
   'operator_code',
   '{operator_code,linked_by,linked_at}', '{}', '{}'),
  ('staff_preferences', NULL,
   NULL,
   '(SELECT name FROM auth_user WHERE id = $1->>''user_id'')',
   '{user_id}', '{dashboards,notifications}', '{}'),
  ('crew_assignments', NULL,
   NULL,
   '($1->>''operator_code'') || '' on '' || ($1->>''machine_code'')',
   '{id,machine_code,operator_code,created_by}', '{}', '{week_of,machine_code,operator_code}'),
  ('daily_task_sheets', NULL,
   NULL,
   'to_char(($1->>''day'')::date, ''MM/DD/YY'')',
   '{day}', '{sheet}', '{}'),
  ('delivery_board_tags', NULL, NULL, 'name', '{id,sort_order}', '{}', '{}'),
  ('delivery_board_notes', NULL,
   NULL,
   'coalesce(to_char(($1->>''note_date'')::date, ''MM/DD/YY''), $1->>''lane'')',
   '{id,sort_order,created_by}', '{}', '{}'),
  ('delivery_courier_trips', NULL,
   NULL,
   'to_char(($1->>''trip_date'')::date, ''MM/DD/YY'')',
   '{id,created_by}', '{}', '{}'),
  ('price_increases', NULL, NULL, 'name', '{id,created_by,applied_by}', '{}', '{}'),
  ('price_increase_customers', 'price_increases',
   'increase_id',
   'customer_code',
   '{increase_id,customer_code}', '{}', '{}'),
  ('board_price_book_scheduled', 'board_price_books',
   'book_code',
   '($1->>''book_code'') || '' from '' || to_char(($1->>''effective_date'')::date, ''MM/DD/YY'')',
   '{id,book_code,created_by}', '{body}', '{}');

-- The lists History already recorded, now that a screen shows them: the name each row goes by,
-- here and on their changes so far.
UPDATE change_history_tables t SET label_column = v.label
FROM (VALUES
  ('machines', 'code'), ('machine_alternates', '($1->>''alternate_code'') || '' for '' || ($1->>''machine_code'')'),
  ('materials', 'grade'), ('flutes', 'code'), ('styles', 'style_no'), ('trucks', 'name'),
  ('drivers', 'name'), ('delivery_post_codes', 'postcode'), ('quoting_rates', 'rates_key'),
  ('board_price_books', 'name'), ('accounting_years', 'year_no'),
  ('accounting_periods', '($1->>''period_no'') || '' of '' || ($1->>''year_no'')'),
  ('reference_codes', 'replace($1->>''kind'', ''_'', '' '') || '' '' || ($1->>''code'')'),
  ('outside_process_contracts', '($1->>''process_code'') || '' at '' || ($1->>''supplier_code'')'),
  ('calendar_days', 'to_char(($1->>''day'')::date, ''MM/DD/YY'') || coalesce('' on '' || ($1->>''machine_code''), '''')'),
  ('working_week_days', 'to_char(date ''2024-01-01'' + ($1->>''weekday'')::int - 1, ''FMDay'') || coalesce('' on '' || ($1->>''machine_code''), '''')')
) AS v (name, label)
WHERE t.table_name = v.name;
UPDATE change_history_tables SET whole_columns = '{value}'
WHERE table_name IN ('quoting_rates', 'quoting_settings');
UPDATE change_history_tables SET whole_columns = '{body}' WHERE table_name = 'board_price_books';
UPDATE change_history_tables SET whole_columns = '{attributes}' WHERE table_name = 'reference_codes';

UPDATE change_history h SET label = m.grade FROM materials m
WHERE h.table_name = 'materials' AND h.record_id = m.id::text;
UPDATE change_history h SET label = s.style_no FROM styles s
WHERE h.table_name = 'styles' AND h.record_id = s.id::text;
UPDATE change_history SET label = replace(replace(record_id, '/', ' '), '_', ' ')
WHERE table_name = 'reference_codes';
UPDATE change_history SET label = record_id
WHERE table_name IN ('machines', 'flutes', 'trucks', 'drivers', 'delivery_post_codes',
                     'quoting_rates', 'board_price_books', 'accounting_years');

SELECT track_change_history();
