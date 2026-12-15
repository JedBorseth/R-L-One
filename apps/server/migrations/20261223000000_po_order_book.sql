-- PO order book (PCKt008): the supplier's acknowledgement of each line and the value the
-- buyer expects to be invoiced. Supplier invoice matching (InvNo, invoiced value, Inv Comp)
-- is left for later.

ALTER TABLE purchase_order_lines
  -- OrderlineBOX `OrderAckn`: set when the supplier confirms the line; who and when are kept.
  ADD COLUMN acknowledged_at timestamptz,
  ADD COLUMN acknowledged_by text REFERENCES auth_user (id),
  -- OrderlineBOX `Value` (`poexpvalue`). NULL: the line's own value is expected.
  ADD COLUMN expected_value numeric(14, 2) CHECK (expected_value >= 0);

-- The order book's "unacknowledged only" filter reads open lines without an acknowledgement.
CREATE INDEX purchase_order_lines_unacknowledged_idx ON purchase_order_lines (due_on)
  WHERE acknowledged_at IS NULL AND status IN ('open', 'part_received');
