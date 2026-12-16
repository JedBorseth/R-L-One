-- Customer returns (docs/quote-to-invoice-gaps.md 5.10): goods a customer sends back against a
-- despatch. Each line either goes back into stock on a new pallet at what the despatch cost
-- (`restock`) or is thrown away (`scrap`, a loss at that cost, no stock). With `reopen_lines`
-- the order lines' despatched quantity drops by what came back, so it can ship again. A
-- credit note is raised from the return or an existing one linked to it (`credit_note_id`).

CREATE TABLE customer_returns (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  despatch_no     integer NOT NULL REFERENCES despatch_notes (despatch_no),
  customer_code   text NOT NULL REFERENCES customers (code) ON UPDATE CASCADE,
  returned_on     date NOT NULL DEFAULT current_date,
  reason          text NOT NULL CHECK (reason IN ('damaged', 'wrong_item', 'quality',
                                                  'over_delivered', 'not_ordered', 'other')),
  notes           text NOT NULL DEFAULT '',
  -- Where restocked lines went; null when every line was scrapped.
  location_code   text,
  location_k      text GENERATED ALWAYS AS ('location') STORED,
  reopen_lines    boolean NOT NULL DEFAULT false,
  credit_note_id  integer REFERENCES invoices (id),
  created_by      text REFERENCES auth_user (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (location_k, location_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX customer_returns_despatch_idx ON customer_returns (despatch_no);
CREATE INDEX customer_returns_customer_idx ON customer_returns (customer_code, returned_on);
CREATE INDEX customer_returns_credit_idx ON customer_returns (credit_note_id)
  WHERE credit_note_id IS NOT NULL;

CREATE TABLE customer_return_lines (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  return_id            integer NOT NULL REFERENCES customer_returns (id) ON DELETE CASCADE,
  despatch_line_id     integer NOT NULL REFERENCES despatch_lines (id),
  sales_order_line_id  integer NOT NULL REFERENCES sales_order_lines (id),
  part_id              integer NOT NULL REFERENCES parts (id),
  quantity             numeric(14, 2) NOT NULL CHECK (quantity > 0),
  disposition          text NOT NULL CHECK (disposition IN ('restock', 'scrap')),
  -- What one unit cost when it was despatched: the restocked pallet's cost, or the loss.
  unit_cost            numeric(14, 4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  -- The pallet a restocked line came back on.
  pallet_id            integer REFERENCES pallets (id),
  UNIQUE (return_id, despatch_line_id),
  CHECK ((disposition = 'restock') = (pallet_id IS NOT NULL))
);
CREATE INDEX customer_return_lines_despatch_line_idx
  ON customer_return_lines (despatch_line_id);
CREATE INDEX customer_return_lines_order_line_idx
  ON customer_return_lines (sales_order_line_id);

-- Restocked goods come back on a ledger movement of their own.
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type IN (
  'goods_receipt', 'production_receipt', 'despatch_issue', 'material_issue',
  'material_return', 'adjustment', 'transfer_out', 'transfer_in',
  'supplier_return', 'allocation', 'stocktake', 'customer_return'));

SELECT track_live_changes();
