-- Document number series that share a table must never run into each other.
--
-- OrderlineBOX tells document types apart by number range (bought-in POs 40xxx, sundry
-- 50xxx, board 70xxx; despatch/invoice 500xxx, manual invoices 700xxx, credit notes 900xxx).
-- Nothing stopped one range growing into the next, where the insert would collide with an
-- existing number. A series now has a ceiling and refuses to go past it.
-- See docs/orderline-departures.md ("Number ranges" and "Job numbers").

ALTER TABLE number_sequences
  ADD COLUMN max_value integer,
  ADD CONSTRAINT number_sequences_within_range
    CHECK (max_value IS NULL OR next_value <= max_value + 1);

UPDATE number_sequences SET max_value = 49999 WHERE name = 'po_bought_in';
UPDATE number_sequences SET max_value = 69999 WHERE name = 'po_sundry';
UPDATE number_sequences SET max_value = 699999 WHERE name = 'despatch';
UPDATE number_sequences SET max_value = 899999 WHERE name = 'manual_invoice';

-- Stock jobs (no order line) get their own 7-digit series. Jobs of order lines are
-- order number x 100 + line (8 digits), so a job number never equals an order number.
INSERT INTO number_sequences (name, next_value, max_value) VALUES ('stock_job', 1000000, 9999999);

-- An order line's job number has two digits for the line.
ALTER TABLE sales_order_lines ADD CONSTRAINT sales_order_lines_line_no_max CHECK (line_no <= 99);

CREATE OR REPLACE FUNCTION next_number(sequence_name text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  value integer;
  ceiling integer;
BEGIN
  SELECT next_value, max_value INTO value, ceiling
  FROM number_sequences WHERE name = sequence_name
  FOR UPDATE;
  IF value IS NULL THEN
    RAISE EXCEPTION 'unknown number sequence %', sequence_name;
  END IF;
  IF ceiling IS NOT NULL AND value > ceiling THEN
    RAISE EXCEPTION 'number sequence % has used its range (last number %)', sequence_name, ceiling;
  END IF;
  UPDATE number_sequences SET next_value = next_value + 1 WHERE name = sequence_name;
  RETURN value;
END;
$$;
