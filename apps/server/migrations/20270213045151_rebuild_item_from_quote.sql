-- "Rebuild from quote" (docs/quoting.md, "Rebuild an item from a quote"): the item version a
-- quote was filled in from and is applied back to as that item's next version, and what the item
-- could not tell the quote, for whoever checks it. Every existing quote is of no item: null.
ALTER TABLE quotes
  ADD COLUMN rebuild_spec_version_id integer REFERENCES spec_versions (id) ON DELETE SET NULL,
  ADD COLUMN rebuild_notes text[] NOT NULL DEFAULT '{}';
CREATE INDEX quotes_rebuild_idx ON quotes (rebuild_spec_version_id)
  WHERE rebuild_spec_version_id IS NOT NULL;
