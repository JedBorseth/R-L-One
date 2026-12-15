-- Call-off schedules and deliver-to prices (go-live questionnaire S6, 2026-12-14).
--
-- A call-off schedule splits an order line (a blanket quantity) into instalments, each with
-- its own delivery date, quantity and customer reference. The line's works order still makes
-- the whole quantity up front; the stock waits on the job's pallets until each instalment is
-- called off. Every despatch line names the instalment it delivered, so an instalment's
-- despatched quantity is the sum of its despatch lines on despatch notes not cancelled.
CREATE TABLE sales_order_call_offs (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sales_order_line_id  integer NOT NULL REFERENCES sales_order_lines (id),
  -- 1, 2, 3 ... in delivery date order, renumbered whenever the schedule is saved.
  seq                  integer NOT NULL CHECK (seq > 0),
  due_on               date NOT NULL,
  quantity             numeric(14, 2) NOT NULL CHECK (quantity > 0),
  reference            text NOT NULL DEFAULT '',
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by           text REFERENCES auth_user (id),
  UNIQUE (sales_order_line_id, seq) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX sales_order_call_offs_due_idx ON sales_order_call_offs (due_on);

-- An instalment with despatches cannot be deleted (no cascade).
ALTER TABLE despatch_lines ADD COLUMN call_off_id integer REFERENCES sales_order_call_offs (id);
CREATE INDEX despatch_lines_call_off_idx ON despatch_lines (call_off_id)
  WHERE call_off_id IS NOT NULL;

-- A deliver-to price is a customer price list for one of the customer's delivery addresses.
-- Orders delivered there take their price from it before the customer's default list (the one
-- with no address). Bands, history and price increases work the same for both.
ALTER TABLE customer_prices ADD COLUMN delivery_address_id integer
  REFERENCES delivery_addresses (id);
ALTER TABLE customer_prices
  DROP CONSTRAINT customer_prices_customer_code_part_id_customer_part_no_key;
ALTER TABLE customer_prices
  ADD CONSTRAINT customer_prices_list_key
  UNIQUE NULLS NOT DISTINCT (customer_code, part_id, customer_part_no, delivery_address_id);
CREATE INDEX customer_prices_delivery_address_idx ON customer_prices (delivery_address_id)
  WHERE delivery_address_id IS NOT NULL;
