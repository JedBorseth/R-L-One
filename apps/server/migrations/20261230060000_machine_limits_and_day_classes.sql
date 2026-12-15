-- Machine limits and settings OrderlineBOX keeps on Maintain Machines (WIPm002), and day
-- classes on the production calendar (WIPm016).

-- Panel and chop limits, sixteenths of an inch; NULL = no limit. The panel limits are checked
-- against a box's length and width panels, the chop limits against the length of the sheet
-- the machine cuts or feeds (along the chop).
ALTER TABLE machines
  ADD COLUMN min_panel_16ths integer CHECK (min_panel_16ths > 0),
  ADD COLUMN max_panel_16ths integer CHECK (max_panel_16ths > 0),
  ADD COLUMN min_chop_16ths  integer CHECK (min_chop_16ths > 0),
  ADD COLUMN max_chop_16ths  integer CHECK (max_chop_16ths > 0),
  -- The trim a machine that does not die-cut takes off the sheet, across the deckle and chop.
  ADD COLUMN deckle_trim_16ths integer NOT NULL DEFAULT 0 CHECK (deckle_trim_16ths >= 0),
  ADD COLUMN chop_trim_16ths   integer NOT NULL DEFAULT 0 CHECK (chop_trim_16ths >= 0),
  -- Extra crew on a sheet wider or longer than these sizes (either one is enough).
  ADD COLUMN extra_operators integer NOT NULL DEFAULT 0 CHECK (extra_operators >= 0),
  ADD COLUMN extra_operators_width_16ths  integer CHECK (extra_operators_width_16ths > 0),
  ADD COLUMN extra_operators_length_16ths integer CHECK (extra_operators_length_16ths > 0),
  -- When the machine's day starts, 'HH:MM'.
  ADD COLUMN day_start text CHECK (day_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Tooling limits: dies, knives and reverse tools it can carry at once.
  ADD COLUMN max_tools         integer CHECK (max_tools >= 0),
  ADD COLUMN max_knives        integer CHECK (max_knives >= 0),
  ADD COLUMN max_reverse_tools integer CHECK (max_reverse_tools >= 0),
  -- Order limits: the least board an order should run (square feet of sheets) and the
  -- largest quantity it should take.
  ADD COLUMN min_board_ft2 numeric(12, 2) CHECK (min_board_ft2 >= 0),
  ADD COLUMN max_order_qty integer CHECK (max_order_qty > 0);

ALTER TABLE machines
  ADD CHECK (min_panel_16ths IS NULL OR max_panel_16ths IS NULL
             OR min_panel_16ths <= max_panel_16ths),
  ADD CHECK (min_chop_16ths IS NULL OR max_chop_16ths IS NULL
             OR min_chop_16ths <= max_chop_16ths);

-- A dated day's class: normal (hours, plannable), closed, holiday (a public holiday, closed),
-- short (fewer hours than usual) or catch_up (overtime, plannable by hand only). catch_up
-- stays the flag planning reads; the trigger below keeps the two in step and fills the class
-- for writes that do not give one (hours 0 is closed, catch_up is catch_up, else normal).
ALTER TABLE calendar_days ADD COLUMN day_class text
  CHECK (day_class IN ('normal', 'closed', 'holiday', 'short', 'catch_up'));

CREATE FUNCTION calendar_days_class() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.day_class IS NOT DISTINCT FROM OLD.day_class
     AND (NEW.catch_up IS DISTINCT FROM OLD.catch_up OR NEW.hours IS DISTINCT FROM OLD.hours) THEN
    -- Hours or the catch-up flag changed without the class: work the class out again,
    -- keeping a holiday or short day where it still fits.
    IF NOT ((OLD.day_class = 'holiday' AND NEW.hours = 0 AND NOT NEW.catch_up)
            OR (OLD.day_class = 'short' AND NEW.hours > 0 AND NOT NEW.catch_up)) THEN
      NEW.day_class := NULL;
    END IF;
  END IF;
  IF NEW.day_class IS NULL THEN
    NEW.day_class := CASE WHEN NEW.hours = 0 THEN 'closed'
                          WHEN NEW.catch_up THEN 'catch_up'
                          ELSE 'normal' END;
  END IF;
  NEW.catch_up := NEW.day_class = 'catch_up';
  RETURN NEW;
END $$;

CREATE TRIGGER calendar_days_class BEFORE INSERT OR UPDATE ON calendar_days
  FOR EACH ROW EXECUTE FUNCTION calendar_days_class();

UPDATE calendar_days SET day_class = CASE
  WHEN hours = 0 AND note ILIKE '%holiday%' THEN 'holiday'
  WHEN hours = 0 THEN 'closed'
  WHEN catch_up THEN 'catch_up'
  ELSE 'normal'
END;

ALTER TABLE calendar_days
  ALTER COLUMN day_class SET NOT NULL,
  ADD CHECK (day_class NOT IN ('closed', 'holiday') OR hours = 0),
  ADD CHECK (day_class NOT IN ('normal', 'short', 'catch_up') OR hours > 0);
