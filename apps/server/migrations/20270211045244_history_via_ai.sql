-- History says when a person made a change through an AI connected to RL One (docs/mcp.md):
-- "ZZ Name via AI MCP". The server sets `rlone.via_ai` for the transaction, as it does the
-- person. Changes made before this don't say.
ALTER TABLE change_history ADD COLUMN via_ai boolean NOT NULL DEFAULT false;

-- As before, but for `via_ai`.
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
