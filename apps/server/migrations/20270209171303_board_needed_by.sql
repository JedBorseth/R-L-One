-- When a job's board is needed (Trello card 112, "Board decisions: show the customer's due
-- date"). Board to order and Board decisions both show it as "Board needed by", from one rule
-- (apps/server/src/queues/boardSql.ts, BOARD_NEEDED_BY): the board required date the order was
-- entered with, else the day of the job's first open planned step, else an estimate this many
-- of the plant's working days before the customer's due date. Until now an unplanned job's
-- board was wanted on the day its boxes were due.
ALTER TABLE planning_settings
  ADD COLUMN board_lead_days integer NOT NULL DEFAULT 3
    CHECK (board_lead_days BETWEEN 0 AND 30);

-- The plant's working day `days` working days before `day`: the company calendar (a dated
-- calendar_days row with no machine, else the company working_week_days row for the weekday),
-- counting only normal working days (hours, and not a catch-up day). 0 days is `day` itself.
-- Gives up a year back.
CREATE FUNCTION plant_working_days_before(day date, days integer) RETURNS date
LANGUAGE plpgsql STABLE AS $$
DECLARE
  candidate date := day;
  remaining integer := greatest(coalesce(days, 0), 0);
  looked integer := 0;
  works boolean;
BEGIN
  IF day IS NULL THEN
    RETURN NULL;
  END IF;
  WHILE remaining > 0 AND looked < 366 LOOP
    candidate := candidate - 1;
    looked := looked + 1;
    SELECT coalesce(
             (SELECT c.hours > 0 AND NOT c.catch_up FROM calendar_days c
              WHERE c.machine_code IS NULL AND c.day = candidate),
             (SELECT k.hours > 0 AND NOT k.catch_up FROM working_week_days k
              WHERE k.machine_code IS NULL AND k.weekday = extract(isodow FROM candidate)::int),
             extract(isodow FROM candidate)::int BETWEEN 1 AND 5)
      INTO works;
    IF works THEN
      remaining := remaining - 1;
    END IF;
  END LOOP;
  RETURN candidate;
END
$$;
