-- Collection stops on delivery trips (docs/transport.md, "Collection stops"; docs/departures.md):
-- a call at a supplier among a delivery trip's drops, to pick up purchase order lines on the
-- way. The lines go in trip_collections, as on a collection trip, so the driver's Collected
-- button and booking in when the truck is back work the same. Additive: existing trips and
-- collection trips are unchanged.

-- Where a supplier is, pasted from Google Maps, as for customers and their delivery addresses:
-- the supplier's own address and each order / collection address. Both or neither.
ALTER TABLE suppliers
  ADD COLUMN latitude numeric(9, 6),
  ADD COLUMN longitude numeric(9, 6),
  ADD CONSTRAINT suppliers_location_check CHECK ((latitude IS NULL) = (longitude IS NULL));

ALTER TABLE supplier_addresses
  ADD COLUMN latitude numeric(9, 6),
  ADD COLUMN longitude numeric(9, 6),
  ADD CONSTRAINT supplier_addresses_location_check
    CHECK ((latitude IS NULL) = (longitude IS NULL));

-- A collection stop. seq places it among the trip's delivery stops: trip_stops.seq and
-- trip_pickups.seq are one order (the service keeps them apart). The goods are collected from
-- the supplier address, else the supplier's own.
CREATE TABLE trip_pickups (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trip_no             integer NOT NULL REFERENCES trips (trip_no) ON DELETE CASCADE,
  seq                 integer NOT NULL CHECK (seq > 0),
  supplier_code       text NOT NULL REFERENCES suppliers (code) ON UPDATE CASCADE,
  supplier_address_id integer REFERENCES supplier_addresses (id),
  notes               text NOT NULL DEFAULT '',
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_pickups_trip_idx ON trip_pickups (trip_no, seq);

-- The collection stop a line is collected at, on a delivery trip; null on a collection trip.
ALTER TABLE trip_collections
  ADD COLUMN pickup_id integer REFERENCES trip_pickups (id) ON DELETE CASCADE;
CREATE INDEX trip_collections_pickup_idx ON trip_collections (pickup_id)
  WHERE pickup_id IS NOT NULL;

SELECT track_live_changes();
