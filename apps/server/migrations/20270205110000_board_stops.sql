-- Stops on the delivery board that are not deliveries (Trello card 77; docs/transport.md,
-- "Board stops"): quick stops staff add by hand (pick up 6 empty pallets, drop off a sample)
-- and PO pickups (a supplier's purchase order lines to fetch). A collection stop on a delivery
-- trip is already a stop that is not a drop (trip_pickups, 20270127000000_collection_stops.sql),
-- so trip_pickups takes both: the trip's order, clock, load, printouts and driver mode treat a
-- quick stop as they treat a collection stop. Additive: existing collection stops are
-- unchanged (kind 'collect', on their trip).

ALTER TABLE trip_pickups
  -- collect: a supplier's PO lines (a collection stop, a PO pickup on the board);
  -- pickup / dropoff: a quick stop, something not in the system.
  ADD COLUMN kind        text NOT NULL DEFAULT 'collect'
                         CHECK (kind IN ('collect', 'pickup', 'dropoff')),
  -- On no trip, where it sits on the delivery board, as delivery_board_places does for an
  -- order line: a holding lane, or a day.
  ADD COLUMN lane        text CHECK (lane IN ('unscheduled', 'hold', 'pickup', 'day')),
  ADD COLUMN plan_date   date,
  -- Its place among the cards of its lane on no trip, in the same numbers as
  -- delivery_board_places.sort_order (20270205090000_delivery_board_order.sql); null after the
  -- ordered ones. On a trip its place is seq, among the trip's stops.
  ADD COLUMN sort_order  integer CHECK (sort_order > 0),
  -- A quick stop's address (free text), what it is, and who to ask for there.
  ADD COLUMN address     text NOT NULL DEFAULT '' CHECK (length(address) <= 500),
  ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  ADD COLUMN contact     text NOT NULL DEFAULT '' CHECK (length(contact) <= 100),
  ADD COLUMN phone       text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  -- Pallets a quick stop picks up or drops off; null for none.
  ADD COLUMN pallets     integer CHECK (pallets BETWEEN 1 AND 60),
  -- Where a quick stop is, when its address was filled in from one on the map.
  ADD COLUMN latitude    numeric(9, 6),
  ADD COLUMN longitude   numeric(9, 6),
  -- A quick stop the driver (or the office) ticked done.
  ADD COLUMN done_at     timestamptz,
  ADD COLUMN done_by     text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN created_by  text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN updated_at  timestamptz NOT NULL DEFAULT now(),
  ALTER COLUMN trip_no DROP NOT NULL,
  ALTER COLUMN seq DROP NOT NULL,
  ALTER COLUMN supplier_code DROP NOT NULL,
  ADD CONSTRAINT trip_pickups_on_trip_check CHECK ((trip_no IS NULL) = (seq IS NULL)),
  ADD CONSTRAINT trip_pickups_board_place_check CHECK (trip_no IS NOT NULL OR lane IS NOT NULL),
  ADD CONSTRAINT trip_pickups_board_day_check CHECK (lane IS NULL OR (lane = 'day') = (plan_date IS NOT NULL)),
  ADD CONSTRAINT trip_pickups_kind_fields_check CHECK (
    CASE WHEN kind = 'collect' THEN supplier_code IS NOT NULL
         ELSE supplier_code IS NULL AND length(description) > 0 AND length(address) > 0 END),
  ADD CONSTRAINT trip_pickups_quick_location_check CHECK ((latitude IS NULL) = (longitude IS NULL));

CREATE INDEX trip_pickups_board_idx ON trip_pickups (lane, plan_date) WHERE trip_no IS NULL;

-- A PO pickup's lines while it is on no trip. On a trip they are its trip_collections, so they
-- are collected and booked in as any collection is; moving it off a trip brings them back here.
CREATE TABLE trip_pickup_lines (
  pickup_id              integer NOT NULL REFERENCES trip_pickups (id) ON DELETE CASCADE,
  purchase_order_line_id integer NOT NULL REFERENCES purchase_order_lines (id) ON DELETE CASCADE,
  seq                    integer NOT NULL CHECK (seq > 0),
  PRIMARY KEY (pickup_id, purchase_order_line_id)
);
CREATE INDEX trip_pickup_lines_line_idx ON trip_pickup_lines (purchase_order_line_id);

SELECT track_live_changes();
