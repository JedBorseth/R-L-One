-- The roll a job is sheeted off (Trello card 99, docs/roll-stock.md "Planning a job's roll").
--
-- job_rolls: each roll (a pallet of a roll part) picked for a job when it is planned. While the
-- job is open and the roll unused, the plan holds its linear feet on the roll: free roll stock
-- and job demand on Roll stock leave them out. `lin_ft` is what the planner typed; null means
-- the feet are worked out from the job's sheets (so a change of quantity recalculates them).
-- Booking the job's run issues the roll at the feet booked (the planned feet unless changed)
-- and marks the plan used, with the feet and the material issue it became.
CREATE TABLE job_rolls (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no              integer NOT NULL REFERENCES works_orders (wo_no) ON DELETE CASCADE,
  pallet_id          integer NOT NULL REFERENCES pallets (id),
  lin_ft             numeric(10, 1) CHECK (lin_ft > 0),
  used_at            timestamptz,
  used_lin_ft        numeric(10, 1) CHECK (used_lin_ft >= 0),
  material_issue_id  integer REFERENCES material_issues (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_rolls_wo_idx ON job_rolls (wo_no);
CREATE INDEX job_rolls_pallet_idx ON job_rolls (pallet_id) WHERE used_at IS NULL;
-- A roll is planned once per job at a time.
CREATE UNIQUE INDEX job_rolls_open_key ON job_rolls (wo_no, pallet_id) WHERE used_at IS NULL;

-- Linear feet added to the first roll of a job for set-up waste; 0 until the planner sets it.
ALTER TABLE works_orders
  ADD COLUMN roll_waste_ft numeric(10, 1) NOT NULL DEFAULT 0 CHECK (roll_waste_ft >= 0);

SELECT track_live_changes();
