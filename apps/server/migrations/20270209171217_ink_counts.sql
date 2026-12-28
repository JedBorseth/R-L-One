-- Counting ink on the shelf (Trello card "Ink to order: create an adjustable PO from the
-- suggestions, and correct on-hand ink on the same screen", docs/ink.md). Ink used on a job is
-- only a guess, so on hand drifts from what is really there. A count replaces on hand: the
-- difference goes through the stock ledger as an adjustment, and the count is kept here with the
-- old and new amounts, who and when, so Ink to order can show when each ink was last counted and
-- flag the ones not counted in a while. A count that finds what RL One already had changes no
-- stock but is still kept.
CREATE TABLE ink_counts (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_id     integer NOT NULL REFERENCES ink_parts (part_id) ON DELETE CASCADE,
  -- On hand before and after, in the ink's unit.
  old_qty     numeric(14, 3) NOT NULL,
  new_qty     numeric(14, 3) NOT NULL CHECK (new_qty >= 0),
  note        text NOT NULL DEFAULT '',
  counted_by  text REFERENCES auth_user (id),
  counted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ink_counts_part_idx ON ink_counts (part_id, counted_at DESC);

-- How many days without a count before Ink to order flags an ink.
ALTER TABLE company_settings
  ADD COLUMN ink_count_days integer NOT NULL DEFAULT 30
    CHECK (ink_count_days BETWEEN 1 AND 365);

SELECT track_live_changes();
