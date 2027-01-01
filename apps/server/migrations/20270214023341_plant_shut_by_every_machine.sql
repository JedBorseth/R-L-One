-- A holiday put on the machines one at a time is the plant's holiday too. The import brings the
-- old system's calendar over machine by machine, so a statutory holiday is a closed day on every
-- machine with no company row, and the rules that read only company rows called the plant open.

CREATE INDEX calendar_days_day_idx ON calendar_days (day);

-- Whether the machines themselves say the plant is shut on `day`: more than half of those in use
-- have a row of their own with no hours. One machine down is not a closure, and a machine bought
-- after the holidays were put in does not open the plant.
CREATE FUNCTION plant_machines_shut(day date) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT 2 * (SELECT count(*) FROM calendar_days c
              JOIN machines m ON m.code = c.machine_code AND m.active
              WHERE c.day = $1 AND c.hours = 0)
         > (SELECT count(*) FROM machines WHERE active)
$$;

-- As in 20270212093109, with the machines' own closed days.
CREATE OR REPLACE FUNCTION plant_open_day(day date) RETURNS date
LANGUAGE plpgsql STABLE AS $$
DECLARE
  candidate date := day;
  works boolean;
BEGIN
  IF day IS NULL THEN
    RETURN NULL;
  END IF;
  WHILE candidate < day + 731 LOOP
    SELECT coalesce(
             (SELECT c.hours > 0 FROM calendar_days c
              WHERE c.machine_code IS NULL AND c.day = candidate),
             coalesce(
               (SELECT k.hours > 0 FROM working_week_days k
                WHERE k.machine_code IS NULL AND k.weekday = extract(isodow FROM candidate)::int),
               extract(isodow FROM candidate)::int BETWEEN 1 AND 5)
             AND NOT plant_machines_shut(candidate))
      INTO works;
    IF works THEN
      RETURN candidate;
    END IF;
    candidate := candidate + 1;
  END LOOP;
  RETURN day;
END
$$;

CREATE OR REPLACE FUNCTION plant_due_on(day date, days integer) RETURNS date
LANGUAGE plpgsql STABLE AS $$
DECLARE
  candidate date := day;
  remaining integer := greatest(coalesce(days, 0), 0);
  looked integer := 0;
BEGIN
  IF day IS NULL THEN
    RETURN NULL;
  END IF;
  WHILE remaining > 0 AND looked < 1500 LOOP
    candidate := candidate + 1;
    looked := looked + 1;
    IF NOT coalesce(
             (SELECT c.hours = 0 FROM calendar_days c
              WHERE c.machine_code IS NULL AND c.day = candidate),
             plant_machines_shut(candidate)) THEN
      remaining := remaining - 1;
    END IF;
  END LOOP;
  RETURN plant_open_day(candidate);
END
$$;

-- As in 20270209171303, with the machines' own closed days.
CREATE OR REPLACE FUNCTION plant_working_days_before(day date, days integer) RETURNS date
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
             coalesce(
               (SELECT k.hours > 0 AND NOT k.catch_up FROM working_week_days k
                WHERE k.machine_code IS NULL AND k.weekday = extract(isodow FROM candidate)::int),
               extract(isodow FROM candidate)::int BETWEEN 1 AND 5)
             AND NOT plant_machines_shut(candidate))
      INTO works;
    IF works THEN
      remaining := remaining - 1;
    END IF;
  END LOOP;
  RETURN candidate;
END
$$;
