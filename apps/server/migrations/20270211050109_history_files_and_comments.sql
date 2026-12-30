-- Files and comments are recorded in History (docs/change-history.md): adding, changing and
-- deleting one, with what it was. Until now a deleted file or comment left no trace, and an
-- edited comment kept only its new words.
--
-- Both belong to whichever kind of record they are on, so a recorded table's root can now be
-- '*': its root expression then gives the record's table and id as text[]. A table can also
-- name columns to leave out, and columns to keep in full however long (a comment runs to 4000
-- characters, and History otherwise keeps only a digest of a value over 2 KB).
ALTER TABLE change_history_tables
  ADD COLUMN skipped_columns text[] NOT NULL DEFAULT '{}',
  ADD COLUMN whole_columns text[] NOT NULL DEFAULT '{}';

-- As before, but for a root of '*' and the columns kept in full.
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
             THEN jsonb_build_array(old_row -> n.key, n.value)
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

  INSERT INTO change_history (actor, via_ai, table_name, record_id, action, root_table, root_id, label, changes)
  VALUES (
    nullif(current_setting('rlone.user_id', true), ''),
    coalesce(current_setting('rlone.via_ai', true), '') = 'on',
    TG_TABLE_NAME, rec_id, lower(TG_OP), root_tbl, r_id,
    CASE WHEN label_col = '' THEN NULL ELSE full_row ->> label_col END,
    diff
  );
  RETURN NULL;
END $function$;

-- As before, with each table's own columns to leave out and to keep in full.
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

-- The record a file is on, from whichever of its record columns is set.
CREATE FUNCTION attachment_history_root(file jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY[r.root_table, file ->> r.col]
  FROM (VALUES
    ('customers', 'customer_code'), ('quotes', 'quote_id'), ('specs', 'spec_id'),
    ('sales_orders', 'order_no'), ('works_orders', 'wo_no'), ('purchase_orders', 'po_no'),
    ('suppliers', 'supplier_code'), ('despatch_notes', 'despatch_no'), ('tooling', 'tooling_id'),
    ('complaints', 'complaint_id'), ('purchase_invoices', 'purchase_invoice_id'),
    ('goods_receipts', 'grn_no'), ('supplier_returns', 'supplier_return_id'),
    ('customer_returns', 'customer_return_id'), ('trips', 'trip_no'),
    ('crm_tasks', 'crm_task_id'), ('quote_requests', 'quote_request_id')
  ) AS r (root_table, col)
  WHERE file ->> r.col IS NOT NULL
$$;

-- The record a comment is on. Its key is the one the record's page has, which for a quote, an
-- invoice or an item is not the row's id that History files it under.
CREATE FUNCTION comment_history_root(comment jsonb) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT CASE comment ->> 'record_kind'
    WHEN 'quote' THEN (SELECT ARRAY['quotes', id::text] FROM quotes
                       WHERE quote_no = (comment ->> 'record_key')::int)
    WHEN 'invoice' THEN (SELECT ARRAY['invoices', id::text] FROM invoices
                         WHERE invoice_no = (comment ->> 'record_key')::int)
    WHEN 'spec' THEN (SELECT ARRAY['specs', id::text] FROM specs
                      WHERE item_no = comment ->> 'record_key')
    ELSE (SELECT ARRAY[r.root_table, comment ->> 'record_key']
          FROM (VALUES
            ('customer', 'customers'), ('supplier', 'suppliers'), ('salesOrder', 'sales_orders'),
            ('job', 'works_orders'), ('purchaseOrder', 'purchase_orders'),
            ('despatch', 'despatch_notes'), ('supplierInvoice', 'purchase_invoices'),
            ('goodsReceipt', 'goods_receipts'), ('supplierReturn', 'supplier_returns'),
            ('customerReturn', 'customer_returns'), ('trip', 'trips'),
            ('complaint', 'complaints'), ('crmTask', 'crm_tasks'),
            ('quoteRequest', 'quote_requests')
          ) AS r (kind, root_table)
          WHERE r.kind = comment ->> 'record_kind')
  END
$$;

-- Left out: which record it is on (that is whose History shows it, and a renamed customer
-- would otherwise add an entry for every file and comment), who and when (History says), and a
-- file's content and where it is stored.
INSERT INTO change_history_tables
  (table_name, root_table, root_expr, label_column, skipped_columns, whole_columns) VALUES
  ('attachments', '*', 'attachment_history_root($1)', 'file_name',
   ARRAY['id', 'customer_code', 'quote_id', 'spec_id', 'order_no', 'wo_no', 'po_no', 'supplier_code',
         'despatch_no', 'tooling_id', 'complaint_id', 'purchase_invoice_id', 'grn_no',
         'supplier_return_id', 'customer_return_id', 'trip_no', 'crm_task_id', 'quote_request_id',
         'uploaded_by', 'uploaded_at', 'approved_by', 'copied_from_id', 'content', 'content_type',
         'storage_key'],
   '{}'),
  ('comments', '*', 'comment_history_root($1)', NULL,
   ARRAY['id', 'record_kind', 'record_key', 'author_id', 'edited_at'], ARRAY['body']);

SELECT track_change_history();
