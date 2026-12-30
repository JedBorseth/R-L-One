-- "CAD ready" on a job (audit gap O-1): who marked it and when. It is shown on the job and in
-- planning, and blocks nothing. No existing job is marked.
ALTER TABLE works_orders
  ADD COLUMN cad_ready_at timestamptz,
  ADD COLUMN cad_ready_by text REFERENCES auth_user(id) ON DELETE SET NULL;

-- How long a die or plate is kept after it last ran, in months: Tooling's disposal list holds
-- those unused for longer. 24 months, the company's own retention rule; it only fills in a list.
ALTER TABLE system_parameters
  ADD COLUMN tooling_keep_months integer NOT NULL DEFAULT 24
    CHECK (tooling_keep_months BETWEEN 1 AND 120);

-- The first day from `day` on that the plant is open, by the company calendar: a dated
-- calendar_days row with no machine, else the company working_week_days row for the weekday,
-- else Monday to Friday. Goods can go out on a catch-up day, so one counts as open. Gives up two
-- years on.
CREATE FUNCTION plant_open_day(day date) RETURNS date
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
             (SELECT k.hours > 0 FROM working_week_days k
              WHERE k.machine_code IS NULL AND k.weekday = extract(isodow FROM candidate)::int),
             extract(isodow FROM candidate)::int BETWEEN 1 AND 5)
      INTO works;
    IF works THEN
      RETURN candidate;
    END IF;
    candidate := candidate + 1;
  END LOOP;
  RETURN day;
END
$$;

-- The due date a lead time of `days` calendar days from `day` suggests: days the plant is shut
-- on by date (closures and holidays) are not counted, and it is a day the plant is open.
CREATE FUNCTION plant_due_on(day date, days integer) RETURNS date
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
    IF NOT EXISTS (SELECT 1 FROM calendar_days c
                   WHERE c.machine_code IS NULL AND c.day = candidate AND c.hours = 0) THEN
      remaining := remaining - 1;
    END IF;
  END LOOP;
  RETURN plant_open_day(candidate);
END
$$;
