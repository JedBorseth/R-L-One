-- Trim added by hand: a lot that was never on a job or in stock in RL One (an opening count,
-- sheets found on the floor). It is a trim move with no job and no board it was cut from,
-- nothing written off, and always a reason. Moves already saved keep their source, 'job' or
-- 'stock'.
ALTER TABLE trim_moves DROP CONSTRAINT trim_moves_source_check;
ALTER TABLE trim_moves ADD CONSTRAINT trim_moves_source_check
  CHECK (source IN ('job', 'stock', 'added'));
ALTER TABLE trim_moves ADD CONSTRAINT trim_moves_added_check CHECK (
  source <> 'added'
  OR (from_wo_no IS NULL AND from_part_id IS NULL AND from_quantity = 0
      AND write_off_value = 0 AND btrim(reason) <> ''));
