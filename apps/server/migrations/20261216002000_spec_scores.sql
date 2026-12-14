-- Scores on a spec version, for the job sheet: the corrugator (mill, first-way) scores across
-- the blank width and the cross (second-way, slotter) scores along its length. Each entry is
-- one part in sixteenths of an inch, in order, so the parts add up to the blank:
-- {34, 293, 34} is 2 1/8" | 18 5/16" | 2 1/8". Empty means none recorded.
-- OrderlineBOX keeps them as free text (`firstwayscores`, `secondwayscores`).

ALTER TABLE spec_versions
  ADD COLUMN mill_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (mill_scores_16ths) AND cardinality(mill_scores_16ths) <= 12),
  ADD COLUMN cross_scores_16ths integer[] NOT NULL DEFAULT '{}'
    CHECK (0 < ALL (cross_scores_16ths) AND cardinality(cross_scores_16ths) <= 12);
