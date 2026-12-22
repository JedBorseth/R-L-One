-- Courier trips on the delivery board (Trello card 76; docs/transport.md, "Delivery board"):
-- deliveries a courier takes on a day, grouped as staff say "Courier 1", "Courier 2", the way
-- our own trucks' trips are "Trip 1", "Trip 2". A courier trip is the board's alone: no truck
-- or driver of ours, so it never reaches the trips board, a load or pick list, the route
-- estimate or driver mode. Its number is its place among the day's courier trips.
CREATE TABLE delivery_courier_trips (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trip_date  date NOT NULL,
  -- Who carries it, when staff say ("Purolator"); empty until then.
  carrier    text NOT NULL DEFAULT '' CHECK (length(carrier) <= 100),
  created_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_courier_trips_date ON delivery_courier_trips (trip_date);

-- The courier trip a delivery planned for a day goes on. Deleting the courier trip leaves its
-- deliveries on the day.
ALTER TABLE delivery_board_places
  ADD COLUMN courier_trip_id integer
    REFERENCES delivery_courier_trips (id) ON DELETE SET NULL,
  ADD CHECK (courier_trip_id IS NULL OR lane = 'day');

SELECT track_live_changes();
