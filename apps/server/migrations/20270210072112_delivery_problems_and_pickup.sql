-- Deliveries with a problem, quantities and empty pallets at the door, and customer pickups that
-- are ready (docs/transport.md). Existing deliveries keep their outcome and note, with no
-- quantities or empty pallets recorded; no BOL is marked ready for pickup and no problem is
-- marked as needing nothing more.

-- What arrived of each line that came up short: [{"despatchLineId": 1, "delivered": 8}]. Lines
-- not listed arrived in full, as far as anyone said. And the empty pallets handed back at the
-- door, by pallet size: [{"code": "48X40", "quantity": 4}].
ALTER TABLE stop_deliveries
  ADD COLUMN short_lines jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(short_lines) = 'array'),
  ADD COLUMN empty_pallets jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(empty_pallets) = 'array'),
  ADD CHECK (outcome = 'short' OR short_lines = '[]');
ALTER TABLE delivery_history
  ADD COLUMN short_lines jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(short_lines) = 'array'),
  ADD COLUMN empty_pallets jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(empty_pallets) = 'array');

-- A delivery problem someone looked into that needs no return and no credit. Deleted when the
-- delivery is recorded again or its outcome or short lines change: that is looked into afresh.
CREATE TABLE delivery_problem_resolutions (
  despatch_no  integer PRIMARY KEY REFERENCES despatch_notes (despatch_no) ON DELETE CASCADE,
  note         text NOT NULL CHECK (note <> ''),
  resolved_by  text REFERENCES auth_user (id),
  resolved_at  timestamptz NOT NULL DEFAULT now()
);

-- Finding the few deliveries with a problem among all of them.
CREATE INDEX stop_deliveries_problem_idx ON stop_deliveries (despatch_no)
  WHERE outcome <> 'delivered';

-- When a customer pickup was packed and waiting for the customer, and who said so.
ALTER TABLE despatch_notes
  ADD COLUMN ready_for_pickup_at timestamptz,
  ADD COLUMN ready_for_pickup_by text REFERENCES auth_user (id);

SELECT track_live_changes();
