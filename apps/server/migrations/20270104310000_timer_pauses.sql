-- Pausing a shop-floor timer, and stopping one for now without booking it.
-- See docs/orderline-departures.md ("Shop-floor timers").

-- A pause on a setup or run timer: a break, lunch, another job. Paused time is not booked:
-- a timer's hours are (stopped - started) less its pauses. Null `ended_at` while it is paused;
-- stopping the timer ends it at the stop.
CREATE TABLE production_timer_pauses (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  timer_id      integer NOT NULL REFERENCES production_timers (id) ON DELETE CASCADE,
  started_at    timestamptz NOT NULL DEFAULT now(),
  ended_at      timestamptz,
  reason        text CHECK (reason IN ('break', 'lunch', 'other_job', 'waiting', 'other')),
  paused_by     text REFERENCES auth_user (id),
  resumed_by    text REFERENCES auth_user (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX production_timer_pauses_timer_idx ON production_timer_pauses (timer_id);
-- A timer has one pause open at a time.
CREATE UNIQUE INDEX production_timer_pauses_open_idx ON production_timer_pauses (timer_id)
  WHERE ended_at IS NULL;

-- Stopped for now: the timer stopped without a booking, and its time waits to be booked with
-- the next timer stopped on the same operation, which sets `booking_id`. Held time that has
-- not been booked yet is `held AND booking_id IS NULL`.
ALTER TABLE production_timers ADD COLUMN held boolean NOT NULL DEFAULT false;
ALTER TABLE production_timers ADD CONSTRAINT production_timers_held_check
  CHECK (NOT held OR (stopped_at IS NOT NULL AND NOT discarded AND kind IN ('setup', 'run')));
CREATE INDEX production_timers_held_idx ON production_timers (job_operation_id)
  WHERE held AND booking_id IS NULL;

SELECT track_live_changes();
