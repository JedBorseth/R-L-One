-- What the quote import reads from RL Packaging's old quote letters is a quote waiting for a
-- check, not an item (docs/quote-import.md, docs/departures.md "AI-converted items and quotes").
-- So a quote can hold what only an item could: the dated prices of its old letter, and the
-- original files it was read from. Converting the quote copies both to the item. Existing rows
-- all belong to items and stay as they are; `pnpm import:items-to-quotes` moves them.

ALTER TABLE spec_price_history
  ALTER COLUMN spec_id DROP NOT NULL,
  ADD COLUMN quote_id integer REFERENCES quotes (id) ON DELETE CASCADE,
  ADD CONSTRAINT spec_price_history_one_record CHECK (num_nonnulls(spec_id, quote_id) = 1);
CREATE UNIQUE INDEX spec_price_history_quote_idx
  ON spec_price_history (quote_id, priced_on, quantity) WHERE quote_id IS NOT NULL;

ALTER TABLE attachments
  DROP CONSTRAINT attachments_original_quote_on_item,
  ADD CONSTRAINT attachments_original_quote_on_item_or_quote
    CHECK (NOT original_quote OR num_nonnulls(spec_id, quote_id) = 1);
CREATE UNIQUE INDEX attachments_quote_source_path_idx
  ON attachments (quote_id, source_path) WHERE quote_id IS NOT NULL AND source_path IS NOT NULL;
