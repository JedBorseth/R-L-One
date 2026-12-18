-- Edit item recalculates the blank, scores and ordered sheet from the style and sizes (the
-- quote's calculation). Each flag says whether staff typed over that calculated value, so
-- Recalculate is offered and a later change does not overwrite it.
-- NULL: saved before RL One kept the flag. Existing items keep their stored blanks; the
-- screen shows such a value as manual when it differs from the calculation.
ALTER TABLE spec_versions
  ADD COLUMN blank_manual boolean,
  ADD COLUMN scores_manual boolean,
  ADD COLUMN sheet_manual boolean;
