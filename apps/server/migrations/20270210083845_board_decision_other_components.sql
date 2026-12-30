-- A board decision chooses the board for a job's first component. This says whether processing
-- it also orders the board the job's other components (a second component, a laminated item's
-- inner sleeve) are short of. Decisions made before this did not, so they stay false.
ALTER TABLE board_decisions
  ADD COLUMN with_other_components boolean NOT NULL DEFAULT false;
