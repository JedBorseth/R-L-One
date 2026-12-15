-- The history of an order line's quantity, due date and price changes, with the options
-- staff chose: whether the job's quantity and due date followed, and whether the price was
-- kept, re-priced at the new quantity or typed in (go-live questionnaire S2, 2026-12-14).
-- OrderlineBOX keeps no such history and moves neither the job nor the cost price: see
-- docs/orderline-departures.md ("Order line amendments").

CREATE TABLE sales_order_line_amendments (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sales_order_line_id   integer NOT NULL REFERENCES sales_order_lines (id),
  amended_at            timestamptz NOT NULL DEFAULT now(),
  amended_by            text REFERENCES auth_user (id),
  old_quantity          numeric(14, 2) NOT NULL,
  new_quantity          numeric(14, 2) NOT NULL,
  old_due_on            date NOT NULL,
  new_due_on            date NOT NULL,
  old_price             numeric(14, 4) NOT NULL,
  new_price             numeric(14, 4) NOT NULL,
  price_option          text NOT NULL CHECK (price_option IN ('keep', 'reprice', 'set')),
  old_cost_price        numeric(14, 4) NOT NULL,
  new_cost_price        numeric(14, 4) NOT NULL,
  wo_no                 integer REFERENCES works_orders (wo_no),
  job_quantity_from     numeric(14, 2),
  job_quantity_to       numeric(14, 2),
  job_due_from          date,
  job_due_to            date,
  note                  text NOT NULL DEFAULT '',
  CHECK ((job_quantity_from IS NULL) = (job_quantity_to IS NULL)),
  CHECK ((job_due_from IS NULL) = (job_due_to IS NULL))
);
CREATE INDEX sales_order_line_amendments_line_idx
  ON sales_order_line_amendments (sales_order_line_id, amended_at);
