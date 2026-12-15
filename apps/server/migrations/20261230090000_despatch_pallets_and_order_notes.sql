-- Despatch parity with OrderlineBOX (PCKt004, PCKt009, SOPe017).

-- How many pallets the consignment went on (`labelqty`), and how they break down: groups of
-- pallets holding the same quantity each (`PCKt001eca`, e.g. 3 pallets of 500 and 1 of 120).
ALTER TABLE despatch_notes
  ADD COLUMN pallet_count integer CHECK (pallet_count >= 0),
  ADD COLUMN pallet_groups jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(pallet_groups) = 'array');

-- The pallets each line went on (`nopallets` on Despatch By Customer).
ALTER TABLE despatch_lines
  ADD COLUMN pallet_count integer CHECK (pallet_count >= 0);

-- Notes staff add to an order, for example from Delivery Requirements (`Note`).
CREATE TABLE sales_order_notes (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_no    integer NOT NULL REFERENCES sales_orders (order_no),
  note        text NOT NULL CHECK (btrim(note) <> ''),
  created_by  text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_order_notes_order_idx ON sales_order_notes (order_no, created_at);
