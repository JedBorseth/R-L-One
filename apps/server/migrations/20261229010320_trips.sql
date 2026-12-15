-- Trips (docs/transport.md, "Trips"): one truck's run from the plant through ordered stops
-- and back. A stop is a despatch going on our own truck; a despatch is on one trip at most.

-- Trips are numbered RT-101 on, as the reference app numbers its routes.
INSERT INTO number_sequences (name, next_value) VALUES ('trip', 101);

CREATE TABLE trips (
  trip_no       integer PRIMARY KEY,
  trip_date     date NOT NULL,
  truck_code    text NOT NULL REFERENCES trucks (code) ON UPDATE CASCADE,
  driver_code   text REFERENCES drivers (code) ON UPDATE CASCADE,
  -- When it leaves the plant; null for the trip settings' first departure.
  depart_at     text CHECK (depart_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- planned: its stops can change; dispatched: the truck has left; done: it is back.
  status        text NOT NULL DEFAULT 'planned'
                  CHECK (status IN ('planned', 'dispatched', 'done')),
  notes         text NOT NULL DEFAULT '',
  dispatched_at timestamptz,
  done_at       timestamptz,
  created_by    text REFERENCES auth_user (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trips_date_idx ON trips (trip_date);

CREATE TABLE trip_stops (
  trip_no     integer NOT NULL REFERENCES trips (trip_no) ON DELETE CASCADE,
  seq         integer NOT NULL CHECK (seq > 0),
  despatch_no integer NOT NULL UNIQUE REFERENCES despatch_notes (despatch_no),
  -- Floor spots set by hand (a 48x96 sheet pallet takes two); null counts its pallets.
  spots       integer CHECK (spots BETWEEN 1 AND 60),
  -- The call-ahead tick.
  called_at   timestamptz,
  PRIMARY KEY (trip_no, seq)
);
