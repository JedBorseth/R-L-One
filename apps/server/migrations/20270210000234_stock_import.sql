-- Where `pnpm import:inventory` (docs/inventory-import.md) records what it has loaded: each
-- item of the accounting system's stock list, the RL One part its stock went on, and the
-- quantity and cost it set. A later run finds the same part again, so nothing is loaded twice,
-- and can tell that staff have moved a part's stock since (what is on hand is no longer what
-- was loaded). It also keeps the item's number in that system.
CREATE TABLE stock_import_items (
  source     text NOT NULL CHECK (source <> ''),
  source_no  text NOT NULL CHECK (source_no <> ''),
  part_id    integer NOT NULL REFERENCES parts (id) ON DELETE CASCADE,
  quantity   numeric(14, 2) NOT NULL,
  unit_cost  numeric(18, 8),   -- null: the list had no cost for it
  loaded_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, source_no)
);
CREATE INDEX stock_import_items_part_idx ON stock_import_items (part_id);

SELECT track_live_changes();
