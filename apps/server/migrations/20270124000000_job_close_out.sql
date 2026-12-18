-- Close-out checks: soft checks when a job's finished goods are booked to stock (the floor
-- tablet and the office alike), and the job's reconciliation, planned against actual, done in
-- the office before the job is completed. Only adds columns with defaults and a new table:
-- existing rows are unchanged.

-- How far a job's good and scrap may be from what its board should give, percent, before
-- booking to stock or reconciling the job asks why. Setup > Company.
ALTER TABLE company_settings
  ADD COLUMN yield_tolerance_pct numeric(5, 2) NOT NULL DEFAULT 5
    CHECK (yield_tolerance_pct >= 0 AND yield_tolerance_pct <= 50);

-- What a booking to stock was checked against: whether it was the job's last, who checked the
-- last box off the machine, and the warnings shown (one a line) that someone overrode with
-- the receipt's reason.
ALTER TABLE job_receipts
  ADD COLUMN final_booking boolean NOT NULL DEFAULT false,
  ADD COLUMN last_off_initials text NOT NULL DEFAULT ''
    CHECK (length(last_off_initials) <= 10),
  ADD COLUMN check_warnings text NOT NULL DEFAULT '';

-- A job reconciled: what was planned, what was booked before, and what was really used and
-- made. Saving it moved board and finished stock to match (its own issues, returns, receipts
-- and bookings, each in the job's history too).
CREATE TABLE job_close_outs (
  id                     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no                  integer NOT NULL REFERENCES works_orders (wo_no),
  planned_board_part_id  integer REFERENCES parts (id),
  actual_board_part_id   integer REFERENCES parts (id),
  board_switched         boolean NOT NULL DEFAULT false,
  planned_number_up      numeric(10, 2),
  actual_number_up       numeric(10, 2),
  planned_sheets         numeric(14, 2),
  issued_sheets          numeric(14, 2) NOT NULL DEFAULT 0,
  actual_sheets          numeric(14, 2) NOT NULL DEFAULT 0,
  planned_good           numeric(14, 2) NOT NULL DEFAULT 0,
  booked_good            numeric(14, 2) NOT NULL DEFAULT 0,
  actual_good            numeric(14, 2) NOT NULL DEFAULT 0,
  booked_scrap           numeric(14, 2) NOT NULL DEFAULT 0,
  actual_scrap           numeric(14, 2) NOT NULL DEFAULT 0,
  planned_pallets        integer,
  booked_pallets         integer NOT NULL DEFAULT 0,
  actual_pallets         integer NOT NULL DEFAULT 0,
  -- What the board really used should have given, and what is not accounted for (expected
  -- less good less scrap); null when it can't be worked out.
  expected_good          numeric(14, 2),
  unaccounted            numeric(14, 2),
  variance_pct           numeric(8, 2),
  tolerance_pct          numeric(5, 2) NOT NULL DEFAULT 0,
  last_off_initials      text NOT NULL DEFAULT '' CHECK (length(last_off_initials) <= 10),
  warnings               text NOT NULL DEFAULT '',
  reason                 text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  created_by             text REFERENCES auth_user (id),
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_close_outs_wo_idx ON job_close_outs (wo_no);

-- In the job's History, with its receipts, issues and bookings.
SELECT record_history('job_close_outs', 'works_orders', 'wo_no', NULL);

SELECT track_live_changes();
