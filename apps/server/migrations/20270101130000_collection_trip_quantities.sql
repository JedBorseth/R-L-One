-- Collection trips (OrderlineBOX PCKm031, PCKm031p; docs/transport.md, "Collection trips"):
-- what each trip collects of a PO line, so the rest of a line collected in part can go on a
-- second trip, and the line's pallets by pallet type.

-- A PO line can now be on several trips: at most one that has not collected it yet (the
-- service checks that, holding the line's lock), and any number that have.
ALTER TABLE trip_collections DROP CONSTRAINT trip_collections_purchase_order_line_id_key;
CREATE INDEX trip_collections_line_idx ON trip_collections (purchase_order_line_id);

-- quantity: what this trip is to collect, set by hand; null for all that is still to collect.
-- collected_qty: what it did collect, recorded when the line is collected (by the driver or
-- when the trip is done); null until then.
ALTER TABLE trip_collections
  ADD COLUMN quantity numeric(14, 2) CHECK (quantity > 0),
  ADD COLUMN collected_qty numeric(14, 2) CHECK (collected_qty >= 0);

-- Lines already collected keep what the trip showed for them: what was still to come, else
-- the whole line.
UPDATE trip_collections tc
SET collected_qty = CASE WHEN l.status IN ('open', 'part_received') AND l.quantity > l.received_qty
                         THEN l.quantity - l.received_qty ELSE l.quantity END
FROM purchase_order_lines l, trips tr
WHERE l.id = tc.purchase_order_line_id AND tr.trip_no = tc.trip_no
  AND (tr.status = 'done' OR l.collection_status = 'collected');

-- The line's pallets by type (OrderlineBOX PCKm031p). When a line has any, its pallets are
-- their total.
CREATE TABLE trip_collection_pallets (
  trip_no                integer NOT NULL,
  purchase_order_line_id integer NOT NULL,
  pallet_type_code       text NOT NULL,
  pallet_type_k          text GENERATED ALWAYS AS ('pallet_type') STORED,
  pallets                integer NOT NULL CHECK (pallets BETWEEN 1 AND 60),
  PRIMARY KEY (trip_no, purchase_order_line_id, pallet_type_code),
  FOREIGN KEY (trip_no, purchase_order_line_id)
    REFERENCES trip_collections (trip_no, purchase_order_line_id) ON DELETE CASCADE,
  FOREIGN KEY (pallet_type_k, pallet_type_code) REFERENCES reference_codes (kind, code)
);

SELECT track_live_changes();
