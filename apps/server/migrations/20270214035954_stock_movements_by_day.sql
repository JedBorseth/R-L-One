-- The inventory audit lists movements by the day they happened, either way round, a page at a time.
-- An index only: no row changes.
CREATE INDEX stock_movements_moved_idx ON stock_movements (moved_on, occurred_at, id);
