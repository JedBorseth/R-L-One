-- Quoting (docs/quoting.md): board price books, quoting settings and rate tables, quotes
-- with their price breaks, approval history and price increases.
--
-- A quote is a costing worksheet: a quote type (slotted box, pad, partition, ...), the
-- estimator's inputs as JSON, and the engine's results. The engine lives in
-- packages/domain/src/quoting and runs in the browser (live) and on the server (on save).
-- An accepted quote becomes a spec (and optionally a sales order).

-- ---------------------------------------------------------------------------------------
-- Board price books: one per supplier list, kept as the supplier prints it (base grid by
-- tier + adders + surcharges), never as pre-multiplied grade combinations. `body` is the
-- PriceBookBody schema in packages/domain/src/Quote.ts.

CREATE TABLE board_price_books (
  code            text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{1,10}$'),
  name            text NOT NULL CHECK (name <> ''),
  supplier_code   text REFERENCES suppliers (code) ON UPDATE CASCADE,
  currency        text NOT NULL DEFAULT 'CAD' CHECK (currency IN ('CAD', 'USD')),
  effective_date  date NOT NULL DEFAULT current_date,
  body            jsonb NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text REFERENCES auth_user (id)
);

-- Every change keeps the previous body, so a mistake or a supplier increase can be undone.
CREATE TABLE board_price_book_history (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_code       text NOT NULL REFERENCES board_price_books (code) ON UPDATE CASCADE ON DELETE CASCADE,
  effective_date  date NOT NULL,
  body            jsonb NOT NULL,
  reason          text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES auth_user (id)
);
CREATE INDEX board_price_book_history_book_idx ON board_price_book_history (book_code, id DESC);

-- ---------------------------------------------------------------------------------------
-- Quoting settings (one row) and rate tables (one row per rates key, e.g. 'boxes').
-- Values are JSON merged over the engine's defaults, so a missing key means "default".

CREATE TABLE quoting_settings (
  id          integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  value       jsonb NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES auth_user (id)
);
INSERT INTO quoting_settings (id) VALUES (1);

CREATE TABLE quoting_rates (
  rates_key   text PRIMARY KEY CHECK (rates_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  value       jsonb NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES auth_user (id)
);

-- ---------------------------------------------------------------------------------------
-- Quotes

INSERT INTO number_sequences (name, next_value) VALUES ('quote', 10001);

CREATE TABLE quotes (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_no           integer NOT NULL UNIQUE,
  quote_type         text NOT NULL CHECK (quote_type ~ '^[a-z][a-z0-9_]{0,31}$'),
  -- A quote can be started before the account exists; it needs one to be sent or won.
  customer_code      text REFERENCES customers (code) ON UPDATE CASCADE,
  contact_id         integer REFERENCES contacts (id) ON DELETE SET NULL,
  title              text NOT NULL DEFAULT '',
  quote_date         date NOT NULL DEFAULT current_date,
  valid_days         integer NOT NULL DEFAULT 30 CHECK (valid_days > 0),
  status             text NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft', 'sent', 'won', 'lost')),
  lost_reason_code   text,
  lost_reason_k      text GENERATED ALWAYS AS ('lost_reason') STORED,
  lost_note          text NOT NULL DEFAULT '',
  sent_at            timestamptz,
  decided_at         timestamptz,
  -- The estimator's inputs (shape owned by the quote type's engine) and the engine's last
  -- results (CalcResult), recalculated by the server on every save.
  inputs             jsonb NOT NULL DEFAULT '{}',
  results            jsonb NOT NULL DEFAULT '{}',
  -- Manual selling prices per break, keyed by quantity: {"1000": 1.25}.
  price_overrides    jsonb NOT NULL DEFAULT '{}',
  -- Text printed on the customer's copy, and notes only staff see.
  customer_notes     text NOT NULL DEFAULT '',
  internal_notes     text NOT NULL DEFAULT '',
  -- The Notion-style requirements page: an array of blocks (QuoteNoteBlock).
  notes_doc          jsonb NOT NULL DEFAULT '[]',
  approval_status    text NOT NULL DEFAULT 'none'
                       CHECK (approval_status IN ('none', 'submitted', 'approved', 'changes', 'rejected')),
  -- Set when the quote is converted.
  spec_id            integer REFERENCES specs (id),
  sales_order_no     integer,
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         text REFERENCES auth_user (id),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         text REFERENCES auth_user (id),
  FOREIGN KEY (lost_reason_k, lost_reason_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX quotes_customer_idx ON quotes (customer_code);
CREATE INDEX quotes_status_idx ON quotes (status, approval_status);
CREATE INDEX quotes_created_by_idx ON quotes (created_by);

-- One row per price column of the last calculation, so lists, approvals and reports can
-- query prices without opening the JSON.
CREATE TABLE quote_breaks (
  quote_id         integer NOT NULL REFERENCES quotes (id) ON DELETE CASCADE,
  seq              integer NOT NULL CHECK (seq > 0),
  quantity         numeric(14, 2) NOT NULL CHECK (quantity >= 0),
  unit_cost        numeric(14, 4) NOT NULL DEFAULT 0,
  calc_unit_price  numeric(14, 4) NOT NULL DEFAULT 0,
  unit_price       numeric(14, 4) NOT NULL DEFAULT 0,
  price_override   boolean NOT NULL DEFAULT false,
  total            numeric(14, 2) NOT NULL DEFAULT 0,
  margin_pct       numeric(8, 2) NOT NULL DEFAULT 0,
  labour_hours     numeric(10, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (quote_id, seq)
);

CREATE TABLE quote_events (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id    integer NOT NULL REFERENCES quotes (id) ON DELETE CASCADE,
  action      text NOT NULL CHECK (action IN (
                'created', 'submitted', 'approved', 'changes', 'rejected',
                'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated')),
  note        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text REFERENCES auth_user (id)
);
CREATE INDEX quote_events_quote_idx ON quote_events (quote_id, id);

-- ---------------------------------------------------------------------------------------
-- Price increases. A supplier increase raises a board price book by a % (or records one
-- already in the list). A customer increase raises selling prices by a default % with a
-- different % for any customer, and is drafted, checked and then applied.

CREATE TABLE price_increases (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('supplier', 'customer')),
  name            text NOT NULL CHECK (name <> ''),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied')),
  effective_date  date NOT NULL,
  default_pct     numeric(8, 3) NOT NULL DEFAULT 0,
  -- Supplier increases: the book raised, or record-only when the list already has it.
  book_code       text REFERENCES board_price_books (code) ON UPDATE CASCADE,
  record_only     boolean NOT NULL DEFAULT false,
  include_setup   boolean NOT NULL DEFAULT false,
  notes           text NOT NULL DEFAULT '',
  applied_at      timestamptz,
  applied_by      text REFERENCES auth_user (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES auth_user (id),
  CHECK (kind = 'customer' OR book_code IS NOT NULL)
);

CREATE TABLE price_increase_customers (
  increase_id    integer NOT NULL REFERENCES price_increases (id) ON DELETE CASCADE,
  customer_code  text NOT NULL REFERENCES customers (code) ON UPDATE CASCADE,
  pct            numeric(8, 3) NOT NULL,
  reason         text NOT NULL DEFAULT '',
  PRIMARY KEY (increase_id, customer_code)
);
