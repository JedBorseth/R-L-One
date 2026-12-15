-- Collection trips (OrderlineBOX PCKm031) and the collection status of PO lines (PCKe019):
-- docs/transport.md, "Collection trips". A collection trip is a trip like a delivery trip
-- (same truck, driver, numbering and status), whose items are purchase order lines fetched
-- from suppliers instead of despatches.

-- What the trip does: deliver despatches (every trip so far) or collect from suppliers.
ALTER TABLE trips
  ADD COLUMN kind text NOT NULL DEFAULT 'delivery' CHECK (kind IN ('delivery', 'collection'));
CREATE INDEX trips_kind_date_idx ON trips (kind, trip_date);

-- A PO line to collect, in collection order. A line is on one collection trip at most, and
-- stays on it once the trip is done: that is the line's trip and trip date on the schedule.
-- Pallets set by hand override the estimate from the item's pallet quantity.
CREATE TABLE trip_collections (
  trip_no                integer NOT NULL REFERENCES trips (trip_no) ON DELETE CASCADE,
  purchase_order_line_id integer NOT NULL UNIQUE REFERENCES purchase_order_lines (id),
  seq                    integer NOT NULL CHECK (seq > 0),
  pallets                integer CHECK (pallets BETWEEN 1 AND 60),
  planned_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trip_no, purchase_order_line_id)
);

-- The line's collection status on the collection schedule (OrderlineBOX's On Order, Ready,
-- Collected, Late), set by staff (UpdateStatus) and to collected when its trip is done.
ALTER TABLE purchase_order_lines
  ADD COLUMN collection_status text NOT NULL DEFAULT 'on_order'
    CHECK (collection_status IN ('on_order', 'ready', 'collected', 'late')),
  ADD COLUMN collection_status_at timestamptz,
  ADD COLUMN collection_status_by text REFERENCES auth_user (id);

-- The collection schedule and trip screens follow the new table live (docs/live-updates.md).
SELECT track_live_changes();
