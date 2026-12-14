-- Quote numbers as the customer's three letters + one shared sequence (docs/quoting.md,
-- "Quote numbers"; rl-erp CONTRACT-10 round 22): CPP0001, then AWP0002, then CPP0003.
--
-- A customer owns a quote code: three letters A-Z, never XXX (kept for quotes with no
-- customer), unique across customers. A quote stamps the letters it shows: they follow the
-- customer while the quote is a draft and stay once it is sent, won or lost. `quote_no`
-- stays the quote's key and becomes the shared sequence, restarted at 1 so numbers read
-- CPP0001 rather than CPP10001.
--
-- Existing quotes keep their numbers and get no letters (quote_code NULL): they show as
-- before (10001). New numbers skip any number an existing quote holds.

ALTER TABLE customers
  ADD COLUMN quote_code text
    CHECK (quote_code ~ '^[A-Z]{3}$' AND quote_code <> 'XXX');
CREATE UNIQUE INDEX customers_quote_code_key ON customers (quote_code) WHERE quote_code IS NOT NULL;

ALTER TABLE quotes
  ADD COLUMN quote_code text CHECK (quote_code ~ '^[A-Z]{3}$'),
  -- What staff and customers see: letters + the number padded to at least 4 digits.
  ADD COLUMN reference text GENERATED ALWAYS AS (
    CASE
      WHEN quote_code IS NULL THEN quote_no::text
      WHEN quote_no < 1000 THEN quote_code || lpad(quote_no::text, 4, '0')
      ELSE quote_code || quote_no::text
    END
  ) STORED;
CREATE INDEX quotes_quote_code_idx ON quotes (quote_code, customer_code);

UPDATE number_sequences SET next_value = 1 WHERE name = 'quote';
