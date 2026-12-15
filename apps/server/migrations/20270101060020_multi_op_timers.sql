-- Operations flagged multi-op (WIPm003) can be timed together: a machine runs several timers at
-- once while every one of them is on a multi-op operation. Otherwise one timer runs on a
-- machine at a time, as before. An operation never has two timers running.
-- See docs/orderline-departures.md ("Shop-floor timers").
ALTER TABLE production_timers ADD COLUMN multi_op boolean NOT NULL DEFAULT false;
DROP INDEX production_timers_running_idx;
-- At most one running timer on a machine that is not multi-op; TimerService also refuses a
-- multi-op timer beside one that is not, under the machine's row lock.
CREATE UNIQUE INDEX production_timers_running_idx ON production_timers (machine_code)
  WHERE stopped_at IS NULL AND NOT multi_op;
CREATE UNIQUE INDEX production_timers_running_operation_idx
  ON production_timers (job_operation_id) WHERE stopped_at IS NULL;
