-- An imported item's original quote files (Trello card 115, docs/attachments.md): the docket,
-- letter and CAD from the item's folder in the old quotes on the shared drive, kept with the
-- item as files. They can show costs, margins and customer addresses, so only staff who see
-- prices and contacts see them (ORIGINAL_QUOTE_VIEW), never the shop floor.
--
-- `original_quote` marks them; only an item's file can be one. `source_path` is where the bulk
-- run read the file (`04 Quotes/<letter>/<customer folder>/...`), so a second run attaches
-- nothing twice. A file uploaded by hand has none. Existing files are neither.
ALTER TABLE attachments
  ADD COLUMN original_quote boolean NOT NULL DEFAULT false,
  ADD COLUMN source_path text CHECK (length(source_path) BETWEEN 1 AND 1000),
  ADD CONSTRAINT attachments_original_quote_on_item
    CHECK (NOT original_quote OR spec_id IS NOT NULL),
  ADD CONSTRAINT attachments_source_path_is_original
    CHECK (source_path IS NULL OR original_quote);

CREATE UNIQUE INDEX attachments_spec_source_path_idx
  ON attachments (spec_id, source_path) WHERE source_path IS NOT NULL;
