-- "Material issue complete" on a production booking (the old system's Booking screen,
-- `issuecomplete`): all the job's board has been used, so no more is to be issued and the job
-- stops showing board still to issue. Null until a booking says so.
ALTER TABLE works_orders ADD COLUMN board_issue_completed_at timestamptz;
