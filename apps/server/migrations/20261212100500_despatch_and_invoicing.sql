-- Despatch notes and sales invoices / credit notes.
--
-- A despatch confirms shipment of finished stock against order lines and raises an invoice
-- with the same number in the same transaction. Manual invoices and credit notes have their
-- own number series.

CREATE TABLE despatch_notes (
  despatch_no          integer PRIMARY KEY,
  customer_code        text NOT NULL REFERENCES customers (code),
  delivery_address_id  integer REFERENCES delivery_addresses (id),
  despatch_date        date NOT NULL DEFAULT current_date,
  narrative            text NOT NULL DEFAULT '',
  haulier              text NOT NULL DEFAULT '',
  status               text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  idempotency_key      text UNIQUE,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX despatch_notes_customer_idx ON despatch_notes (customer_code, despatch_date);

CREATE TABLE despatch_lines (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  despatch_no          integer NOT NULL REFERENCES despatch_notes (despatch_no),
  sales_order_line_id  integer NOT NULL REFERENCES sales_order_lines (id),
  part_id              integer NOT NULL REFERENCES parts (id),
  quantity             numeric(14, 2) NOT NULL CHECK (quantity > 0),
  -- Close the order line even if less than ordered was shipped.
  complete_line        boolean NOT NULL DEFAULT false
);
CREATE INDEX despatch_lines_order_line_idx ON despatch_lines (sales_order_line_id);

CREATE TABLE despatch_pallets (
  despatch_line_id  integer NOT NULL REFERENCES despatch_lines (id),
  pallet_id         integer NOT NULL REFERENCES pallets (id),
  quantity          numeric(14, 2) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (despatch_line_id, pallet_id)
);

-- status: awaiting_print -> printed -> posted (sent to accounting); void cancels.
CREATE TABLE invoices (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_no           integer NOT NULL UNIQUE,
  type                 text NOT NULL CHECK (type IN ('invoice', 'manual_invoice', 'credit_note')),
  customer_code        text NOT NULL REFERENCES customers (code),
  delivery_address_id  integer REFERENCES delivery_addresses (id),
  despatch_no          integer UNIQUE REFERENCES despatch_notes (despatch_no),
  sales_order_no       integer REFERENCES sales_orders (order_no),
  credited_invoice_id  integer REFERENCES invoices (id),
  invoice_date         date NOT NULL DEFAULT current_date,
  customer_po          text NOT NULL DEFAULT '',
  narrative            text NOT NULL DEFAULT '',
  currency_code        text NOT NULL DEFAULT 'CAD',
  currency_k           text GENERATED ALWAYS AS ('currency') STORED,
  goods_total          numeric(14, 2) NOT NULL DEFAULT 0,
  tax_total            numeric(14, 2) NOT NULL DEFAULT 0,
  total                numeric(14, 2) NOT NULL DEFAULT 0,
  -- Credit notes only: whether the goods come back into stock (Phase 1 records the flag).
  return_goods         boolean NOT NULL DEFAULT false,
  status               text NOT NULL DEFAULT 'awaiting_print'
                         CHECK (status IN ('awaiting_print', 'printed', 'posted', 'void')),
  printed_at           timestamptz,
  posted_at            timestamptz,
  posting_ref          text NOT NULL DEFAULT '',
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (type <> 'credit_note' OR credited_invoice_id IS NOT NULL),
  FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX invoices_customer_idx ON invoices (customer_code, invoice_date);
CREATE INDEX invoices_status_idx ON invoices (status);

-- Money is stored positive on credit notes; the type gives the sign.
CREATE TABLE invoice_lines (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id           integer NOT NULL REFERENCES invoices (id),
  line_no              integer NOT NULL CHECK (line_no > 0),
  sales_order_line_id  integer REFERENCES sales_order_lines (id),
  despatch_line_id     integer REFERENCES despatch_lines (id),
  credited_line_id     integer REFERENCES invoice_lines (id),
  part_id              integer REFERENCES parts (id),
  description          text NOT NULL DEFAULT '',
  quantity             numeric(14, 2) NOT NULL CHECK (quantity >= 0),
  price                numeric(14, 4) NOT NULL DEFAULT 0,
  price_unit_code      text NOT NULL DEFAULT 'EAC',
  price_unit_k         text GENERATED ALWAYS AS ('unit') STORED,
  goods_value          numeric(14, 2) NOT NULL DEFAULT 0,
  tax_code             text,
  tax_k                text GENERATED ALWAYS AS ('tax_code') STORED,
  tax_rate_pct         numeric(6, 3) NOT NULL DEFAULT 0,
  tax_value            numeric(14, 2) NOT NULL DEFAULT 0,
  cost_price           numeric(14, 4) NOT NULL DEFAULT 0,
  is_charge            boolean NOT NULL DEFAULT false,
  -- The order charge this line bills, so cancelling a despatch can hand a one-off charge
  -- back to its order (invoiced = false) for the next despatch.
  sales_order_charge_id  integer REFERENCES sales_order_charges (id) ON DELETE SET NULL,
  UNIQUE (invoice_id, line_no),
  FOREIGN KEY (price_unit_k, price_unit_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (tax_k, tax_code) REFERENCES reference_codes (kind, code)
);
