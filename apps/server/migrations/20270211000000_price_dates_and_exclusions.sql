-- Price dates that count (docs/departures.md, "Prices with a date to come wait for it"): a price
-- book saved with a date to come, a supplier increase approved ahead of its date and a supplier
-- price change dated ahead wait here, and are put into effect on their day.

-- New prices for a book, waiting for their day: one list per book and date.
CREATE TABLE board_price_book_scheduled (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_code       text NOT NULL REFERENCES board_price_books (code) ON UPDATE CASCADE ON DELETE CASCADE,
  effective_date  date NOT NULL,
  currency        text NOT NULL CHECK (currency IN ('CAD', 'USD')),
  body            jsonb NOT NULL,
  reason          text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES auth_user (id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (book_code, effective_date)
);
CREATE INDEX board_price_book_scheduled_due_idx ON board_price_book_scheduled (effective_date);

-- A new book made ahead of its first list: inactive until this day, then switched on.
ALTER TABLE board_price_books ADD COLUMN starts_on date;

-- An approved supplier increase whose book has not been raised yet: its date is to come.
-- Increases already applied raised their book when they were applied, whatever their date.
ALTER TABLE price_increases ADD COLUMN book_pending boolean NOT NULL DEFAULT false;
CREATE INDEX price_increases_book_pending_idx ON price_increases (effective_date) WHERE book_pending;

-- Items and board grades a customer increase leaves alone.
ALTER TABLE price_increases
  ADD COLUMN exclude_items text[] NOT NULL DEFAULT '{}',
  ADD COLUMN exclude_grades text[] NOT NULL DEFAULT '{}';

-- Supplier price changes: the day the new prices start, and when they were put in (null: waiting).
-- Every change so far was made on the spot.
ALTER TABLE supplier_price_changes
  ADD COLUMN effective_date date NOT NULL DEFAULT current_date,
  ADD COLUMN applied_at timestamptz DEFAULT now(),
  -- Why a change whose day has come could not be put in.
  ADD COLUMN problem text NOT NULL DEFAULT '';
UPDATE supplier_price_changes SET effective_date = created_at::date, applied_at = created_at;
CREATE INDEX supplier_price_changes_waiting_idx ON supplier_price_changes (effective_date)
  WHERE applied_at IS NULL;

SELECT track_live_changes();
