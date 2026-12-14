-- The plant's working week, catch-up days, planning settings and machine sheet-size limits
-- (go-live questionnaire P1, P12 and P13, 2026-12-14).
--
-- A machine's hours on a day now come from, in order: its own calendar_days row, the plant's
-- calendar_days row, its own working_week_days row for that weekday, the company's
-- working_week_days row. Until now a day with no calendar row worked Monday to Friday at the
-- machine's hours_per_day; that column stays on the machine record but no longer sets
-- capacity.

-- A weekday's hours: machine_code NULL is the company week, a machine row overrides one
-- weekday for that machine. weekday is ISO (1 = Monday ... 7 = Sunday). A catch-up day has
-- hours and can be planned onto by hand, but planning suggestions and automatic pushes skip it.
CREATE TABLE working_week_days (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_code  text REFERENCES machines (code),
  weekday       integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  hours         numeric(5, 2) NOT NULL CHECK (hours >= 0 AND hours <= 24),
  catch_up      boolean NOT NULL DEFAULT false,
  CHECK (NOT catch_up OR hours > 0)
);
CREATE UNIQUE INDEX working_week_days_unique_idx
  ON working_week_days (coalesce(machine_code, ''), weekday);

-- The owner's week: Tuesday to Friday 6:00 to 16:30 less two 30-minute breaks (9.5 h);
-- Monday is a catch-up and overtime day (8 h for most machines, 10 h for a few, set per
-- machine); weekends closed.
INSERT INTO working_week_days (machine_code, weekday, hours, catch_up) VALUES
  (NULL, 1, 8, true),
  (NULL, 2, 9.5, false),
  (NULL, 3, 9.5, false),
  (NULL, 4, 9.5, false),
  (NULL, 5, 9.5, false),
  (NULL, 6, 0, false),
  (NULL, 7, 0, false);

-- A dated exception can be a catch-up day too (a Saturday overtime shift).
ALTER TABLE calendar_days ADD COLUMN catch_up boolean NOT NULL DEFAULT false;
ALTER TABLE calendar_days ADD CHECK (NOT catch_up OR hours > 0);

-- Planning settings (one row). buffer_days: working days between when a suggested plan
-- finishes and the order line's due date.
CREATE TABLE planning_settings (
  id           integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  buffer_days  integer NOT NULL DEFAULT 1 CHECK (buffer_days BETWEEN 0 AND 30),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text REFERENCES auth_user (id)
);
INSERT INTO planning_settings (id) VALUES (1);

-- The board sheet sizes a machine takes, in sixteenths of an inch (OrderlineBOX WIPm002
-- min/max board width and length). Width runs along the deckle, length along the chop.
-- NULL = no limit.
ALTER TABLE machines
  ADD COLUMN min_sheet_width_16ths   integer CHECK (min_sheet_width_16ths > 0),
  ADD COLUMN max_sheet_width_16ths   integer CHECK (max_sheet_width_16ths > 0),
  ADD COLUMN min_sheet_length_16ths  integer CHECK (min_sheet_length_16ths > 0),
  ADD COLUMN max_sheet_length_16ths  integer CHECK (max_sheet_length_16ths > 0);
