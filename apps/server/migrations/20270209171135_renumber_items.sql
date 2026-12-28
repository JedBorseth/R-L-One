-- An item can take a new number (`renumberSpec`, docs/departures.md "Item numbers"): staff
-- changed a customer's letters and want its items to match. Everything that keeps the number
-- as text takes the new one with it, the old number stays findable, and the item's history
-- records the change.

-- The numbers an item had before. One leads to one item; renumbered again, every earlier
-- number still leads to it. Kept so search finds an item by the number on old paperwork, the
-- item's page opens from an old link, and no new item is given an old number.
CREATE TABLE spec_former_item_nos (
  former_item_no text PRIMARY KEY CHECK (former_item_no ~ '^[A-Z0-9][A-Z0-9.-]{0,23}$'),
  spec_id integer NOT NULL REFERENCES specs (id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX spec_former_item_nos_spec_idx ON spec_former_item_nos (spec_id, changed_at);

-- The item's history: renumbered from one number to another.
ALTER TABLE spec_events
  ADD COLUMN from_item_no text,
  ADD COLUMN to_item_no text;
ALTER TABLE spec_events DROP CONSTRAINT spec_events_kind_check;
ALTER TABLE spec_events ADD CONSTRAINT spec_events_kind_check
  CHECK (kind IN ('copied_from', 'copied_to', 'moved', 'archived', 'restored', 'ai_reviewed',
                  'renumbered'));

-- A new item number is carried to every record that keeps it as text. Orders, jobs, stock,
-- purchase orders, despatches and invoices name the item's part by id, so they follow without
-- being touched; the part's own number changes here. Runs before `search_updated` (triggers
-- fire by name), so the search index is rebuilt with the former number already on file.
CREATE FUNCTION spec_item_no_follows() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_key text := upper(OLD.item_no);
  new_key text := upper(NEW.item_no);
  old_path text := '/specs/' || OLD.item_no;
BEGIN
  -- Each version's finished part carries its number (CPP1000, CPP1000.1).
  UPDATE parts p SET part_no = item_number(NEW.item_no, v.version_no)
  FROM spec_versions v
  WHERE p.spec_version_id = v.id AND v.spec_id = NEW.id AND p.kind = 'finished'
    AND p.part_no IS DISTINCT FROM item_number(NEW.item_no, v.version_no);
  -- Its quotes, any status: their number is the item's (the generated `reference` follows).
  UPDATE quotes SET item_no = NEW.item_no WHERE item_no = OLD.item_no;
  -- Past recosts list it by number.
  UPDATE spec_recost_lines SET item_no = NEW.item_no WHERE item_no = OLD.item_no;
  -- Comments, watches and notifications name the item by its number.
  UPDATE comments SET record_key = new_key WHERE record_kind = 'spec' AND record_key = old_key;
  UPDATE record_watches SET record_key = new_key
  WHERE record_kind = 'spec' AND record_key = old_key;
  UPDATE notifications
  SET record_key = new_key,
      path = CASE
        WHEN path = old_path OR substr(path, length(old_path) + 1, 1) IN ('?', '#', '/')
          THEN '/specs/' || NEW.item_no || substr(path, length(old_path) + 1)
        ELSE path END
  WHERE record_kind = 'spec' AND record_key = old_key;
  -- The number it had. Not the OrderlineBOX number an import replaces with the item's first
  -- real one: that stays on the item as its old number.
  IF OLD.spec_no IS NULL OR OLD.item_no <> OLD.spec_no::text THEN
    INSERT INTO spec_former_item_nos (former_item_no, spec_id) VALUES (OLD.item_no, NEW.id)
    ON CONFLICT (former_item_no) DO UPDATE SET spec_id = NEW.id, changed_at = clock_timestamp();
  END IF;
  -- Given back a number it had: that number is its own again.
  DELETE FROM spec_former_item_nos WHERE former_item_no = NEW.item_no;
  RETURN NULL;
END $$;

CREATE TRIGGER item_no_follows AFTER UPDATE OF item_no ON specs
  FOR EACH ROW WHEN (OLD.item_no IS DISTINCT FROM NEW.item_no)
  EXECUTE FUNCTION spec_item_no_follows();

-- The search index (20261229010000_item_numbers.sql): a renumbered item is found by any number
-- it had, typed whole or in part, and its line says "was <number>". `number_alt` is still the
-- OrderlineBOX number when it has one, else the number it had last.
CREATE OR REPLACE VIEW search_spec_docs AS
SELECT s.item_no AS id, 'spec' AS kind, s.item_no AS key, s.item_no AS number,
       coalesce(v.description, '') AS title,
       concat_ws(' · ', c.name, nullif(v.customer_ref, ''), 'was ' || f.latest) AS subtitle,
       s.customer_code AS account_code, coalesce(v.status, '') AS status,
       NOT s.archived AND v.status IS DISTINCT FROM 'dead' AS is_open, NULL::date AS doc_date,
       s.id::bigint AS seq, coalesce(s.spec_no::text, f.latest) AS number_alt,
       search_text(concat_ws(' ', s.item_no,
                             (SELECT string_agg(item_number(s.item_no, x.version_no), ' '
                                                ORDER BY x.version_no)
                              FROM spec_versions x WHERE x.spec_id = s.id AND x.version_no > 1),
                             s.spec_no, f.all_nos, c.code, c.name, v.customer_ref, v.alt_ref,
                             v.description,
                             search_size(v.length_16ths, v.width_16ths, v.depth_16ths),
                             v.die_ref, v.print_ref)) AS haystack
FROM specs s
JOIN customers c ON c.code = s.customer_code
LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
LEFT JOIN LATERAL (
  SELECT (array_agg(former_item_no ORDER BY changed_at DESC, former_item_no))[1] AS latest,
         string_agg(former_item_no, ' ' ORDER BY changed_at) AS all_nos
  FROM spec_former_item_nos WHERE spec_id = s.id
) f ON true;

SELECT track_live_changes();
