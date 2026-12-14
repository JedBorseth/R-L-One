-- Stocktakes (go-live questionnaire K1: counts on a scanner or tablet). A stocktake freezes
-- a count list of the book stock per part and location, takes counts from several people at
-- once, and posts the variances to the stock ledger in one step as `stocktake` movements.

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type IN (
  'goods_receipt', 'production_receipt', 'despatch_issue', 'material_issue',
  'material_return', 'adjustment', 'transfer_out', 'transfer_in',
  'supplier_return', 'allocation', 'stocktake'));

CREATE TABLE stocktakes (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  description    text NOT NULL DEFAULT '',
  scope          text NOT NULL CHECK (scope IN ('all', 'finished', 'material')),
  location_code  text,
  location_k     text GENERATED ALWAYS AS ('location') STORED,
  customer_code  text REFERENCES customers (code),
  status         text NOT NULL DEFAULT 'counting'
                   CHECK (status IN ('counting', 'posted', 'cancelled')),
  frozen_at      timestamptz NOT NULL DEFAULT now(),
  created_by     text REFERENCES auth_user (id),
  posted_at      timestamptz,
  posted_by      text REFERENCES auth_user (id),
  FOREIGN KEY (location_k, location_code) REFERENCES reference_codes (kind, code),
  CHECK (customer_code IS NULL OR scope <> 'material')
);
CREATE INDEX stocktakes_status_idx ON stocktakes (status, id DESC);

-- One line per part and location. book_qty and unit_cost are frozen when the stocktake is
-- created; a line a counter adds for stock found off the list has book_qty 0.
CREATE TABLE stocktake_lines (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stocktake_id        integer NOT NULL REFERENCES stocktakes (id),
  part_id             integer NOT NULL REFERENCES parts (id),
  location_code       text NOT NULL,
  location_k          text GENERATED ALWAYS AS ('location') STORED,
  book_qty            numeric(14, 2) NOT NULL,
  unit_cost           numeric(14, 4) NOT NULL DEFAULT 0,
  added_during_count  boolean NOT NULL DEFAULT false,
  posted_delta        numeric(14, 2),
  UNIQUE (stocktake_id, part_id, location_code),
  FOREIGN KEY (location_k, location_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX stocktake_lines_part_idx ON stocktake_lines (part_id, location_code);

-- Each scan or entry is its own row, so several counters never overwrite each other; a
-- line's counted quantity is the sum. A mistaken count is deleted while counting.
CREATE TABLE stocktake_counts (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  line_id        integer NOT NULL REFERENCES stocktake_lines (id),
  quantity       numeric(14, 2) NOT NULL CHECK (quantity >= 0),
  scanned_code   text NOT NULL DEFAULT '',
  counted_by     text REFERENCES auth_user (id),
  counted_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stocktake_counts_line_idx ON stocktake_counts (line_id);
