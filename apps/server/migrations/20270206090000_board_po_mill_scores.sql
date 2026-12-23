-- Board POs for a job whose item has mill scores can order the sheets with those scores or
-- plain (Trello card 86; OrderlineBOX's "Scores?" tick on the board order). Ordering with them
-- is the default.
--
-- `mill_scores_16ths` keeps the item's mill scores on the line when it is raised, in
-- sixteenths as `spec_versions.mill_scores_16ths`, so the PO prints what was ordered even if
-- the item changes later. Empty means none: every line raised before this, and every line
-- that is not board for a job. `with_mill_scores` is whether the sheets are ordered with them.
ALTER TABLE purchase_order_lines
  ADD COLUMN mill_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (mill_scores_16ths) AND cardinality(mill_scores_16ths) <= 12),
  ADD COLUMN with_mill_scores boolean NOT NULL DEFAULT true;

-- A board decision to order says the same, for the PO it raises.
ALTER TABLE board_decisions
  ADD COLUMN with_mill_scores boolean NOT NULL DEFAULT true;
