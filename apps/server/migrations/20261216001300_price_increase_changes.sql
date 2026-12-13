-- Price increases (docs/quoting.md): every price an applied increase changed, so undo can put
-- back exactly what was there.
--
-- A customer increase raises the quantity-break prices of each covered customer's current
-- specs (`spec_break`) and their customer price bands (`customer_band`); one row per price.
-- A supplier increase raises a board price book (`price_book`): the row names the history
-- row that holds the book's previous body and keeps the body the increase wrote, so undo can
-- tell whether the book has been changed since.

CREATE TABLE price_increase_changes (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  increase_id        integer NOT NULL REFERENCES price_increases (id) ON DELETE CASCADE,
  target             text NOT NULL CHECK (target IN ('spec_break', 'customer_band', 'price_book')),
  customer_code      text REFERENCES customers (code) ON UPDATE CASCADE,
  -- spec_break: the spec version and break seq.
  spec_version_id    integer REFERENCES spec_versions (id) ON DELETE CASCADE,
  seq                integer,
  -- customer_band: the customer price and band.
  customer_price_id  integer REFERENCES customer_prices (id) ON DELETE CASCADE,
  from_qty           integer,
  old_price          numeric(14, 4),
  new_price          numeric(14, 4),
  old_markup_pct     numeric(8, 2),
  new_markup_pct     numeric(8, 2),
  -- price_book: the book, the history row with its previous body, and the body written.
  book_code          text REFERENCES board_price_books (code) ON UPDATE CASCADE ON DELETE CASCADE,
  book_history_id    integer REFERENCES board_price_book_history (id) ON DELETE SET NULL,
  new_body           jsonb,
  CHECK (target <> 'spec_break' OR (spec_version_id IS NOT NULL AND seq IS NOT NULL
                                    AND old_price IS NOT NULL AND new_price IS NOT NULL)),
  CHECK (target <> 'customer_band' OR (customer_price_id IS NOT NULL AND from_qty IS NOT NULL
                                       AND old_price IS NOT NULL AND new_price IS NOT NULL)),
  CHECK (target <> 'price_book' OR (book_code IS NOT NULL AND new_body IS NOT NULL))
);
CREATE INDEX price_increase_changes_increase_idx ON price_increase_changes (increase_id);
CREATE INDEX price_increase_changes_break_idx ON price_increase_changes (spec_version_id, seq);
CREATE INDEX price_increase_changes_band_idx ON price_increase_changes (customer_price_id, from_qty);
