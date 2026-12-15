-- Transport planning (docs/transport.md): what OrderlineBOX's vehicles (PCKm026) keep beyond
-- floor spots and weight, and order lines planned onto a trip before they ship (PCKm028s).

-- The vehicle: its registration and type, height (ft), maximum gross weight (lb), tail lift,
-- rear loading, and whether it is short enough for a site that asks for a short vehicle.
-- The pallet configuration is the standard pallet's size (inches) and how many high it
-- stacks: the truck takes floor_spots x stack_high pallets.
ALTER TABLE trucks
  ADD COLUMN registration     text NOT NULL DEFAULT '',
  ADD COLUMN vehicle_type     text NOT NULL DEFAULT '',
  ADD COLUMN height_ft        numeric(4, 1) CHECK (height_ft > 0),
  ADD COLUMN gross_weight_lb  numeric(10, 1) CHECK (gross_weight_lb > 0),
  ADD COLUMN tail_lift        boolean NOT NULL DEFAULT false,
  ADD COLUMN rear_loading     boolean NOT NULL DEFAULT false,
  ADD COLUMN short_vehicle    boolean NOT NULL DEFAULT false,
  ADD COLUMN pallet_length_in integer CHECK (pallet_length_in > 0),
  ADD COLUMN pallet_width_in  integer CHECK (pallet_width_in > 0),
  ADD COLUMN pallet_height_in integer CHECK (pallet_height_in > 0),
  ADD COLUMN stack_high       integer NOT NULL DEFAULT 1 CHECK (stack_high BETWEEN 1 AND 4);

-- An open order line planned onto a trip before it ships: the whole of what it still owes.
-- A line is on one trip at most. Deleting the trip, or marking it done, frees its lines.
CREATE TABLE trip_order_lines (
  trip_no             integer NOT NULL REFERENCES trips (trip_no) ON DELETE CASCADE,
  sales_order_line_id integer NOT NULL UNIQUE REFERENCES sales_order_lines (id),
  seq                 integer NOT NULL CHECK (seq > 0),
  planned_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trip_no, sales_order_line_id)
);
