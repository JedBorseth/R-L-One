-- The prices an item was quoted at, by date and quantity: what an old quote letter's dated
-- price columns say (22 Apr at $x, then 1 Aug +12% at $y, ...). The quote-letter importer
-- writes the rows; the item screen shows them with the customer's increases since the
-- latest date (docs/orderline-departures.md, "Quoted price history per item").
CREATE TABLE spec_price_history (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id         integer NOT NULL REFERENCES specs (id) ON DELETE CASCADE,
  priced_on       date NOT NULL,
  quantity        integer NOT NULL CHECK (quantity > 0),
  -- The price per `price_unit_code` (per thousand for THO, the whole lot for LOT).
  price           numeric(14, 4) NOT NULL CHECK (price >= 0),
  price_unit_code text NOT NULL DEFAULT 'EAC',
  price_unit_k    text GENERATED ALWAYS AS ('unit') STORED,
  currency_code   text NOT NULL DEFAULT 'CAD' CHECK (currency_code IN ('CAD', 'USD')),
  -- The % the source applied on this date, when it says.
  increase_pct    numeric(8, 2),
  -- Where it came from, e.g. the quote letter's file name.
  source          text NOT NULL DEFAULT '',
  created_by      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (spec_id, priced_on, quantity),
  FOREIGN KEY (price_unit_k, price_unit_code) REFERENCES reference_codes (kind, code)
);

SELECT track_live_changes();
