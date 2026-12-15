-- Transport setup (docs/transport.md): drivers, trucks with their floor spots, maximum weight
-- and usual driver, how trips are timed, and where each ship-to is on the map.

CREATE TABLE drivers (
  code       text PRIMARY KEY,
  name       text NOT NULL,
  mobile     text NOT NULL DEFAULT '',
  -- The driver's work email; signing in with it opens driver mode on their own trips.
  email      text UNIQUE CHECK (email = lower(email)),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trucks (
  code              text PRIMARY KEY,
  name              text NOT NULL,
  floor_spots       integer NOT NULL CHECK (floor_spots > 0),
  max_weight_lb     numeric(10, 1) NOT NULL CHECK (max_weight_lb > 0),
  usual_driver_code text REFERENCES drivers (code) ON UPDATE CASCADE,
  notes             text NOT NULL DEFAULT '',
  active            boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- One row. The defaults are the reference app's: 50 km/h average, roads 1.3 times the
-- straight line, 20 minutes a stop and 20 to reload.
CREATE TABLE transport_settings (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  plant_lat      numeric(9, 6),
  plant_lng      numeric(9, 6),
  depart_at      text NOT NULL DEFAULT '07:30',
  average_kmh    numeric(5, 1) NOT NULL DEFAULT 50,
  road_factor    numeric(4, 2) NOT NULL DEFAULT 1.3,
  stop_minutes   integer NOT NULL DEFAULT 20,
  reload_minutes integer NOT NULL DEFAULT 20,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((plant_lat IS NULL) = (plant_lng IS NULL))
);
INSERT INTO transport_settings DEFAULT VALUES;

-- Where a ship-to is, pasted from Google Maps: the account's own address and each delivery
-- address. Both or neither.
ALTER TABLE customers
  ADD COLUMN latitude numeric(9, 6),
  ADD COLUMN longitude numeric(9, 6),
  ADD CONSTRAINT customers_location_check CHECK ((latitude IS NULL) = (longitude IS NULL));

ALTER TABLE delivery_addresses
  ADD COLUMN latitude numeric(9, 6),
  ADD COLUMN longitude numeric(9, 6),
  ADD CONSTRAINT delivery_addresses_location_check
    CHECK ((latitude IS NULL) = (longitude IS NULL));
