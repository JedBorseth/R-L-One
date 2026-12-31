-- What the delivery board says of a delivery goes with it (docs/transport.md, "From the board to
-- the driver"): its appointment and tags onto the BOL, the drop list and driver mode.

-- The part of the day a tag stands for: a BOL of a card tagged Morning gets the morning window.
ALTER TABLE delivery_board_tags
  ADD COLUMN delivery_window text CHECK (delivery_window IN ('am', 'pm'));
UPDATE delivery_board_tags SET delivery_window = 'am' WHERE lower(btrim(name)) = 'morning';
UPDATE delivery_board_tags SET delivery_window = 'pm' WHERE lower(btrim(name)) = 'afternoon';

ALTER TABLE despatch_notes
  -- As the board had them when the BOL was made: {"from", "to", "note"}, and the tags' names.
  ADD COLUMN appointment jsonb,
  ADD COLUMN board_tags text[] NOT NULL DEFAULT '{}',
  -- The trip it was taken off after it shipped, and that trip's day, until it goes on another:
  -- it waits for one on every day from then ("shipped, not on a trip").
  ADD COLUMN off_trip_no integer,
  ADD COLUMN off_trip_date date;
CREATE INDEX despatch_notes_off_trip ON despatch_notes (off_trip_no) WHERE off_trip_no IS NOT NULL;
