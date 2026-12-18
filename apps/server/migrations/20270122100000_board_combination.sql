-- The linerboard combination of a board grade (the old system's board make-up, PCKm001a): its
-- liners and mediums, outside first, each with its weight and paper, the mediums' flutes, and
-- a free-text line. An item can carry its own for a special board, which wins over its grade's.
-- Board purchase orders, the job sheet and the item's Board section print it.
-- Both columns start empty: nothing existing changes.
ALTER TABLE materials ADD COLUMN board_combination jsonb;
ALTER TABLE spec_versions ADD COLUMN board_combination jsonb;
