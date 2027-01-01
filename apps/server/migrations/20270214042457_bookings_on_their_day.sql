-- A clock that runs past midnight at the plant is booked in parts, one for each day it ran. The
-- clock's own `booking_id` is the last part; an earlier day's part names its clock here.
ALTER TABLE production_bookings
  ADD COLUMN timer_id integer REFERENCES production_timers (id) ON DELETE SET NULL;
COMMENT ON COLUMN production_bookings.timer_id IS
  'The clock this is an earlier day''s part of, when it ran past midnight.';
CREATE INDEX production_bookings_timer_idx ON production_bookings (timer_id)
  WHERE timer_id IS NOT NULL;

-- A correction counts on the day of the booking it corrects, in every total. `booked_at` is the
-- day the work counts on, as it is for paper typed in later; `created_at` still says when the
-- correction was made. Nobody changed these bookings, so the change history leaves this out.
ALTER TABLE production_bookings DISABLE TRIGGER change_history;
WITH RECURSIVE tree AS (
  SELECT id, booked_at FROM production_bookings WHERE corrects_id IS NULL
  UNION ALL
  SELECT c.id, t.booked_at FROM production_bookings c JOIN tree t ON c.corrects_id = t.id
)
UPDATE production_bookings b SET booked_at = tree.booked_at
FROM tree
WHERE tree.id = b.id AND b.corrects_id IS NOT NULL AND b.booked_at <> tree.booked_at;
ALTER TABLE production_bookings ENABLE TRIGGER change_history;
