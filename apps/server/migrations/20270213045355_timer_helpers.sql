-- Who else works a run with its operator (two people on one machine). A record of who was
-- there: the hours booked and what they cost do not change.
ALTER TABLE production_timers ADD COLUMN helper_codes text[] NOT NULL DEFAULT '{}';
CREATE INDEX production_timers_booking_idx ON production_timers (booking_id)
  WHERE booking_id IS NOT NULL;
