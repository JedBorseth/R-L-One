-- Sales orders and lines, works orders (jobs) with their operations, production bookings.

CREATE TABLE sales_orders (
  order_no              integer PRIMARY KEY,
  customer_code         text NOT NULL REFERENCES customers (code),
  order_date            date NOT NULL DEFAULT current_date,
  customer_po           text NOT NULL DEFAULT '',
  delivery_address_id   integer REFERENCES delivery_addresses (id),
  special_instructions  text NOT NULL DEFAULT '',
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'cancelled')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_orders_customer_idx ON sales_orders (customer_code, order_date);

CREATE TABLE sales_order_lines (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_no         integer NOT NULL REFERENCES sales_orders (order_no),
  line_no          integer NOT NULL CHECK (line_no > 0),
  part_id          integer NOT NULL REFERENCES parts (id),
  description      text NOT NULL DEFAULT '',
  order_type       text NOT NULL CHECK (order_type IN
                     ('sales_and_works', 'works_only', 'sales_only', 'bought_in', 'stock')),
  quantity         numeric(14, 2) NOT NULL CHECK (quantity > 0),
  price            numeric(14, 4) NOT NULL CHECK (price >= 0),
  price_unit_code  text NOT NULL DEFAULT 'EAC',
  price_unit_k     text GENERATED ALWAYS AS ('unit') STORED,
  cost_price       numeric(14, 4) NOT NULL DEFAULT 0,
  due_on           date NOT NULL,
  plan_on          date,
  customer_po      text NOT NULL DEFAULT '',
  delivery_ref     text NOT NULL DEFAULT '',
  -- Kept in step by despatch; the despatch lines are the record.
  despatched_qty   numeric(14, 2) NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'cancelled')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_no, line_no),
  FOREIGN KEY (price_unit_k, price_unit_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX sales_order_lines_open_idx ON sales_order_lines (due_on) WHERE status = 'open';
CREATE INDEX sales_order_lines_part_idx ON sales_order_lines (part_id);

-- Extra charges on an order (tooling, pallets, carriage). Invoiced with the first despatch,
-- or with every despatch when recurring.
CREATE TABLE sales_order_charges (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_no     integer NOT NULL REFERENCES sales_orders (order_no),
  description  text NOT NULL CHECK (description <> ''),
  value        numeric(14, 2) NOT NULL,
  recurring    boolean NOT NULL DEFAULT false,
  invoiced     boolean NOT NULL DEFAULT false
);

-- A job. Numbered like OrderlineBOX: the sales order number for line 1, order number x 100 +
-- line for later lines (300146 line 2 = 30014602). Stock jobs have no order line.
CREATE TABLE works_orders (
  wo_no                 integer PRIMARY KEY,
  sales_order_line_id   integer UNIQUE REFERENCES sales_order_lines (id),
  part_id               integer NOT NULL REFERENCES parts (id),
  quantity              numeric(14, 2) NOT NULL CHECK (quantity > 0),
  due_on                date NOT NULL,
  status                text NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open', 'in_progress', 'complete', 'cancelled')),
  job_notes             text NOT NULL DEFAULT '',
  special_requirements  text NOT NULL DEFAULT '',
  job_sheet_printed_at  timestamptz,
  completed_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);

-- One step of a job's routing. ISM (issue material) opens and BTS (book to stock) closes
-- every route; booking the BTS operation puts finished stock on a pallet for the job.
CREATE TABLE job_operations (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no            integer NOT NULL REFERENCES works_orders (wo_no),
  seq              integer NOT NULL CHECK (seq > 0),
  machine_code     text NOT NULL REFERENCES machines (code),
  operation_code   text,
  operation_k      text GENERATED ALWAYS AS ('operation_code') STORED,
  setup_minutes    integer NOT NULL DEFAULT 0 CHECK (setup_minutes >= 0),
  run_speed        numeric(12, 2) NOT NULL DEFAULT 0 CHECK (run_speed >= 0),
  operators        integer NOT NULL DEFAULT 1 CHECK (operators >= 0),
  planned_qty      numeric(14, 2) NOT NULL DEFAULT 0,
  planned_on       date,
  sequence_on_day  integer,
  date_locked      boolean NOT NULL DEFAULT false,
  -- Totals of the bookings below, kept in step by the booking service.
  booked_qty       numeric(14, 2) NOT NULL DEFAULT 0,
  scrapped_qty     numeric(14, 2) NOT NULL DEFAULT 0,
  setup_hours      numeric(8, 2) NOT NULL DEFAULT 0,
  run_hours        numeric(8, 2) NOT NULL DEFAULT 0,
  down_hours       numeric(8, 2) NOT NULL DEFAULT 0,
  completed_at     timestamptz,
  UNIQUE (wo_no, seq),
  FOREIGN KEY (operation_k, operation_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX job_operations_plan_idx ON job_operations (machine_code, planned_on);

-- Append-only: a correction is a new row pointing at the one it corrects, with the deltas.
CREATE TABLE production_bookings (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_operation_id  integer NOT NULL REFERENCES job_operations (id),
  good_qty          numeric(14, 2) NOT NULL DEFAULT 0,
  scrap_qty         numeric(14, 2) NOT NULL DEFAULT 0,
  setup_hours       numeric(8, 2) NOT NULL DEFAULT 0,
  run_hours         numeric(8, 2) NOT NULL DEFAULT 0,
  down_hours        numeric(8, 2) NOT NULL DEFAULT 0,
  reason_code       text,
  reason_k          text GENERATED ALWAYS AS ('reason') STORED,
  operator_code     text,
  operator_k        text GENERATED ALWAYS AS ('operator') STORED,
  booked_at         timestamptz NOT NULL DEFAULT now(),
  notes             text NOT NULL DEFAULT '',
  corrects_id       integer REFERENCES production_bookings (id),
  idempotency_key   text UNIQUE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (reason_k, reason_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX production_bookings_op_idx ON production_bookings (job_operation_id);
