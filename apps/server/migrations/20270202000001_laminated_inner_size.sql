-- A laminated box's inner sleeve can have a size of its own (Trello card 53): estimators quote
-- the inner piece to its own size, and a won quote's item keeps it. Its blank, sixteenths:
-- height (across the flutes) × length, and its cross scores along it, glue tab first.
--
-- 0 and empty mean the sleeve is the outer's size, worked out from the outer's blank length,
-- cross scores and depth score as before (`innerSleeveOf`). Every existing item reads that
-- way, so its sleeve stays exactly the outer's size, and keeps following the outer if staff
-- change the outer's scores; nothing is copied into the new columns.
ALTER TABLE spec_versions
  ADD COLUMN inner_blank_width_16ths integer NOT NULL DEFAULT 0
    CHECK (inner_blank_width_16ths >= 0),
  ADD COLUMN inner_blank_length_16ths integer NOT NULL DEFAULT 0
    CHECK (inner_blank_length_16ths >= 0),
  ADD COLUMN inner_cross_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (inner_cross_scores_16ths) AND cardinality(inner_cross_scores_16ths) <= 12);
