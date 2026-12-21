-- Switching an open order line and its unstarted job to the latest version of its item
-- (Trello card 60; `changeOrderLineItem`, docs/departures.md "Spec versions are frozen").

-- A job sheet printed for the old version is void once the job moves: what it says, kept so the
-- job page and the floor warn until the sheet is printed again, and the new sheet says which
-- copy it replaces. Empty when no printed copy was voided.
ALTER TABLE works_orders ADD COLUMN job_sheet_void_note text NOT NULL DEFAULT '';

-- A new version's price asked for by someone without `prices.edit`: the line keeps its price
-- until someone with it approves or rejects the change.
CREATE TABLE order_line_price_changes (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sales_order_line_id  integer NOT NULL REFERENCES sales_order_lines (id),
  -- The line's number, so the order's History names it.
  line_no              integer NOT NULL,
  -- The item the line was switched from, and the one whose price this is.
  from_part_no         text NOT NULL,
  to_part_id           integer NOT NULL REFERENCES parts (id),
  old_price            numeric(14, 4) NOT NULL,
  new_price            numeric(14, 4) NOT NULL,
  -- Where the new price came from, as on a line (`20261220100000_effective_prices`).
  price_source         text NOT NULL CHECK (price_source IN ('break', 'band')),
  price_increase_id    integer REFERENCES price_increases (id),
  pre_increase_price   numeric(14, 4),
  status               text NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  requested_at         timestamptz NOT NULL DEFAULT now(),
  requested_by         text REFERENCES auth_user (id),
  decided_at           timestamptz,
  decided_by           text REFERENCES auth_user (id),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX order_line_price_changes_pending_idx
  ON order_line_price_changes (sales_order_line_id) WHERE status = 'pending';

SELECT record_history(
  'order_line_price_changes', 'sales_orders',
  '(SELECT order_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
  'line_no');

SELECT track_live_changes();
