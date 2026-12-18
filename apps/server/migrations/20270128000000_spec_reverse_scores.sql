-- Reverse scores on a spec (OrderlineBOX's "Reverse Scores?" on a style, PCKm003, and a
-- machine's "Maximum No Of Reverse Tools", WIPm002 `maxrevtools`): which of component 1's
-- cross (slotter) score lines are scored from the other side of the board. Each entry is a
-- score line, counted from 1 at the glue flap end: with cross scores {34, 293, 34} there are
-- two lines, 1 and 2. A job needs a reverse tool for each, checked against the machine's
-- `max_reverse_tools`. Empty means none, as every spec has today.

ALTER TABLE spec_versions
  ADD COLUMN cross_reverse_scores integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (cross_reverse_scores) AND cardinality(cross_reverse_scores) <= 11);
