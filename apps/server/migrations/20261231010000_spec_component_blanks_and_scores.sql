-- A spec of a style with more than one component (OrderlineBOX PCKm003a) records each
-- component's pieces (docs/functional/01-sales-estimating.md 2.7): the second component's blank
-- and number out (OrderlineBOX `dimwidth2`, `dimlength2`, `nodecal2`, `nochop2`) and manual
-- scores for components 2 and 3 (`PCKt001ds`). Component 1 keeps the version's own blank,
-- number out and scores. Zero and empty mean none recorded, as a one-component spec has.

ALTER TABLE spec_versions
  ADD COLUMN blank2_width_16ths integer NOT NULL DEFAULT 0 CHECK (blank2_width_16ths >= 0),
  ADD COLUMN blank2_length_16ths integer NOT NULL DEFAULT 0 CHECK (blank2_length_16ths >= 0),
  ADD COLUMN number_out_deckle2 integer NOT NULL DEFAULT 1 CHECK (number_out_deckle2 > 0),
  ADD COLUMN number_out_chop2 integer NOT NULL DEFAULT 1 CHECK (number_out_chop2 > 0),
  ADD COLUMN component2_mill_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (component2_mill_scores_16ths)
           AND cardinality(component2_mill_scores_16ths) <= 12),
  ADD COLUMN component2_cross_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (component2_cross_scores_16ths)
           AND cardinality(component2_cross_scores_16ths) <= 12),
  ADD COLUMN component3_mill_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (component3_mill_scores_16ths)
           AND cardinality(component3_mill_scores_16ths) <= 12),
  ADD COLUMN component3_cross_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (component3_cross_scores_16ths)
           AND cardinality(component3_cross_scores_16ths) <= 12);
