-- Purchase orders, goods-in, stock pallets, the stock movement ledger and material issues.

CREATE TABLE purchase_orders (
  po_no                         integer PRIMARY KEY,
  type                          text NOT NULL CHECK (type IN ('sundry', 'board', 'stocked_product', 'back_to_back')),
  category                      text NOT NULL CHECK (category IN ('raw_material', 'out_work', 'bought_in', 'sundries')),
  supplier_code                 text NOT NULL REFERENCES suppliers (code),
  supplier_address_id           integer REFERENCES supplier_addresses (id),
  deliver_to                    text NOT NULL DEFAULT 'company' CHECK (deliver_to IN ('company', 'customer')),
  customer_delivery_address_id  integer REFERENCES delivery_addresses (id),
  sales_order_no                integer REFERENCES sales_orders (order_no),
  order_date                    date NOT NULL DEFAULT current_date,
  currency_code                 text NOT NULL DEFAULT 'CAD',
  currency_k                    text GENERATED ALWAYS AS ('currency') STORED,
  notes                         text NOT NULL DEFAULT '',
  status                        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'cancelled')),
  created_at                    timestamptz NOT NULL DEFAULT now(),
  updated_at                    timestamptz NOT NULL DEFAULT now(),
  CHECK (deliver_to <> 'customer' OR customer_delivery_address_id IS NOT NULL),
  FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX purchase_orders_supplier_idx ON purchase_orders (supplier_code, order_date);

-- Value: price_basis 'per_unit' = quantity / unit per-value x price (EAC = 1, THO = 1000);
-- 'per_msf' (board) = quantity x sheet_ft2 / 1000 x price.
CREATE TABLE purchase_order_lines (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_no                integer NOT NULL REFERENCES purchase_orders (po_no),
  line_no              integer NOT NULL CHECK (line_no > 0),
  part_id              integer REFERENCES parts (id),           -- NULL: not stocked (sundry)
  description          text NOT NULL DEFAULT '',
  quantity             numeric(14, 2) NOT NULL CHECK (quantity > 0),
  unit_code            text NOT NULL DEFAULT 'EAC',
  unit_k               text GENERATED ALWAYS AS ('unit') STORED,
  price                numeric(14, 4) NOT NULL DEFAULT 0 CHECK (price >= 0),
  price_basis          text NOT NULL DEFAULT 'per_unit' CHECK (price_basis IN ('per_unit', 'per_msf')),
  sheet_ft2            numeric(12, 4),
  discount_pct         numeric(6, 2) NOT NULL DEFAULT 0,
  due_on               date,
  works_order_no       integer REFERENCES works_orders (wo_no),
  sales_order_line_id  integer REFERENCES sales_order_lines (id),
  received_qty         numeric(14, 2) NOT NULL DEFAULT 0,
  status               text NOT NULL DEFAULT 'open'
                         CHECK (status IN ('open', 'part_received', 'complete', 'cancelled')),
  completed_at         timestamptz,
  UNIQUE (po_no, line_no),
  CHECK (price_basis <> 'per_msf' OR sheet_ft2 IS NOT NULL),
  FOREIGN KEY (unit_k, unit_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX purchase_order_lines_open_idx ON purchase_order_lines (due_on)
  WHERE status IN ('open', 'part_received');
CREATE INDEX purchase_order_lines_part_idx ON purchase_order_lines (part_id);

CREATE TABLE goods_receipts (
  grn_no               integer PRIMARY KEY,
  po_no                integer NOT NULL REFERENCES purchase_orders (po_no),
  supplier_advice_no   text NOT NULL DEFAULT '',
  received_on          date NOT NULL DEFAULT current_date,
  idempotency_key      text UNIQUE,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE goods_receipt_lines (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grn_no         integer NOT NULL REFERENCES goods_receipts (grn_no),
  po_line_id     integer NOT NULL REFERENCES purchase_order_lines (id),
  quantity       numeric(14, 2) NOT NULL CHECK (quantity > 0),
  mark_complete  boolean NOT NULL DEFAULT false
);

-- All physical stock sits on pallets. works_order_no set = allocated to that job (finished
-- stock booked from it, or board reserved for it); NULL = free stock. A pallet emptied to
-- quantity 0 is closed and kept for history.
CREATE TABLE pallets (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_id               integer NOT NULL REFERENCES parts (id),
  location_code         text NOT NULL DEFAULT 'WHSE',
  location_k            text GENERATED ALWAYS AS ('location') STORED,
  pallet_type_code      text,
  pallet_type_k         text GENERATED ALWAYS AS ('pallet_type') STORED,
  reference             text NOT NULL DEFAULT '',
  quantity              numeric(14, 2) NOT NULL CHECK (quantity >= 0),
  unit_cost             numeric(14, 4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  works_order_no        integer REFERENCES works_orders (wo_no),
  source_grn_line_id    integer REFERENCES goods_receipt_lines (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  closed_at             timestamptz,
  FOREIGN KEY (location_k, location_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (pallet_type_k, pallet_type_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX pallets_part_idx ON pallets (part_id) WHERE quantity > 0;
CREATE INDEX pallets_wo_idx ON pallets (works_order_no) WHERE quantity > 0;

-- Append-only stock ledger: one row per pallet quantity change.
CREATE TABLE stock_movements (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_id         integer NOT NULL REFERENCES parts (id),
  pallet_id       integer NOT NULL REFERENCES pallets (id),
  type            text NOT NULL CHECK (type IN (
                    'goods_receipt', 'production_receipt', 'despatch_issue', 'material_issue',
                    'material_return', 'adjustment', 'transfer_out', 'transfer_in',
                    'supplier_return', 'allocation')),
  quantity_delta  numeric(14, 2) NOT NULL,
  unit_cost       numeric(14, 4) NOT NULL DEFAULT 0,
  reference       text NOT NULL DEFAULT '',
  reason_code     text,
  reason_k        text GENERATED ALWAYS AS ('reason') STORED,
  reason_text     text NOT NULL DEFAULT '',
  stock_after     numeric(14, 2) NOT NULL,   -- the part's physical stock after this movement
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (reason_k, reason_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX stock_movements_part_idx ON stock_movements (part_id, occurred_at);

-- Board (or other material) issued from a pallet to a job. A reversal is a new row with a
-- negative quantity pointing at the issue it reverses.
CREATE TABLE material_issues (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no         integer NOT NULL REFERENCES works_orders (wo_no),
  pallet_id     integer NOT NULL REFERENCES pallets (id),
  part_id       integer NOT NULL REFERENCES parts (id),
  quantity      numeric(14, 2) NOT NULL CHECK (quantity <> 0),
  unit_cost     numeric(14, 4) NOT NULL DEFAULT 0,
  issued_at     timestamptz NOT NULL DEFAULT now(),
  reversal_of   integer REFERENCES material_issues (id),
  -- A retried issue with the same key returns the first one instead of taking board again.
  idempotency_key  text UNIQUE
);
CREATE INDEX material_issues_wo_idx ON material_issues (wo_no);
