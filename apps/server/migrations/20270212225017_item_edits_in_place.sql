-- An item is edited in place at any status (docs/departures.md, "An item is edited in place").
-- What was made and what was sent out keep the item as it was; nothing existing changes here:
-- every new column starts empty, which reads the item as it is now, as before.

-- 1. The design a started job is made to, kept when its item is changed under it: the
-- `spec_versions` row as it was. Null: the job reads the item.
ALTER TABLE works_orders ADD COLUMN kept_design jsonb CHECK (jsonb_typeof(kept_design) = 'object');
-- Board part a kept design is cut from (`BOARD_NEEDS`).
CREATE INDEX works_orders_kept_design ON works_orders (wo_no) WHERE kept_design IS NOT NULL;

-- The design a job is made to: the one it kept, else its item version's as it stands. A column
-- added to `spec_versions` later is read from the item for a design kept before it.
-- LIMIT 1 is for the planner: it knows there is one row, and looks it up per job by its key.
-- Without it Postgres merged the lookup into the query around it, and with old statistics it
-- read every item version for every job.
CREATE FUNCTION job_design(version_id integer, kept jsonb) RETURNS SETOF spec_versions
LANGUAGE sql STABLE AS $$
  SELECT lv.* FROM spec_versions lv WHERE lv.id = version_id AND kept IS NULL
  UNION ALL
  SELECT kv.* FROM spec_versions lv CROSS JOIN LATERAL jsonb_populate_record(lv, kept) kv
  WHERE lv.id = version_id AND kept IS NOT NULL
  LIMIT 1
$$;

-- 2. What a document's line says of its item, kept when the item is changed after it was
-- issued: {customerRef, description, boughtIn, palletQty}. Null: it reads the item.
ALTER TABLE despatch_lines ADD COLUMN kept_item jsonb CHECK (jsonb_typeof(kept_item) = 'object');
ALTER TABLE invoice_lines ADD COLUMN kept_item jsonb CHECK (jsonb_typeof(kept_item) = 'object');
ALTER TABLE sales_order_lines ADD COLUMN kept_item jsonb
  CHECK (jsonb_typeof(kept_item) = 'object');

-- 3. What changed on an item since its costing, and its route, were last worked out or
-- checked ("size", "board"): the item page says so until they are.
ALTER TABLE spec_versions
  ADD COLUMN costing_outdated text[] NOT NULL DEFAULT '{}',
  ADD COLUMN route_outdated text[] NOT NULL DEFAULT '{}';

-- 4. Why an ordered item was changed in place.
ALTER TABLE spec_events DROP CONSTRAINT spec_events_kind_check;
ALTER TABLE spec_events ADD CONSTRAINT spec_events_kind_check
  CHECK (kind IN ('copied_from', 'copied_to', 'moved', 'archived', 'restored', 'ai_reviewed',
                  'renumbered', 'design_changed'));

-- Bookkeeping, not changes anyone made: the change itself is in the item's history.
UPDATE change_history_tables SET skipped_columns = skipped_columns || '{kept_design}'::text[]
WHERE table_name = 'works_orders';
UPDATE change_history_tables SET skipped_columns = skipped_columns || '{kept_item}'::text[]
WHERE table_name IN ('despatch_lines', 'invoice_lines', 'sales_order_lines');
UPDATE change_history_tables SET skipped_columns = skipped_columns || '{costing_outdated,route_outdated}'::text[]
WHERE table_name = 'spec_versions';
SELECT track_change_history();
