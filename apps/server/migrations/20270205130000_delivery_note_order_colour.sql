-- Notes on the delivery board that move among the cards and come in colours (Trello card 81;
-- docs/transport.md, "Delivery board"). Additive: an existing note stays where it is, yellow,
-- at the top of its lane (no place yet), on no trip.
ALTER TABLE delivery_board_notes
  ADD COLUMN colour          text NOT NULL DEFAULT 'yellow'
                             CHECK (colour IN ('yellow', 'green', 'blue', 'pink', 'purple', 'grey')),
  -- On a day, the trip of ours or the courier trip it sits on; a deleted trip leaves it on the
  -- day.
  ADD COLUMN trip_no         integer REFERENCES trips (trip_no) ON DELETE SET NULL,
  ADD COLUMN courier_trip_id integer REFERENCES delivery_courier_trips (id) ON DELETE SET NULL,
  -- Its place among the cards where it sits, in the same numbers as
  -- delivery_board_places.sort_order (on a trip, trip_order_lines.seq); null at the top.
  ADD COLUMN sort_order      integer CHECK (sort_order > 0),
  ADD CONSTRAINT delivery_board_notes_trip_day_check
    CHECK ((trip_no IS NULL AND courier_trip_id IS NULL) OR lane = 'day'),
  ADD CONSTRAINT delivery_board_notes_one_trip_check
    CHECK (trip_no IS NULL OR courier_trip_id IS NULL);

CREATE INDEX delivery_board_notes_trip_idx ON delivery_board_notes (trip_no) WHERE trip_no IS NOT NULL;
