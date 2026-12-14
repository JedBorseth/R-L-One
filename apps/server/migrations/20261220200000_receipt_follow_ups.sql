-- Goods-in tolerance and supplier follow-ups (go-live questionnaire U9 and U14, 2026-12-14).
--
-- A receipt line can record how much of what arrived was damaged, with a note. The damaged
-- quantity is part of the quantity received (it is in stock until someone writes it off).
ALTER TABLE goods_receipt_lines
  ADD COLUMN damaged_qty numeric(14, 2) NOT NULL DEFAULT 0
    CHECK (damaged_qty >= 0 AND damaged_qty <= quantity),
  ADD COLUMN damage_note text NOT NULL DEFAULT '';

-- Something to take up with the supplier about a PO line: damaged goods or goods over the
-- ordered quantity (ask for credit), or a line closed more than the tolerance short (ask
-- them to send the rest). Raised by goods-in, cleared by staff once resolved. Rows are kept
-- after clearing, as the history of what was asked for.
CREATE TABLE purchase_follow_ups (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_line_id    integer NOT NULL REFERENCES purchase_order_lines (id),
  -- The receipt line that raised it; NULL when closing the line from the order raised it.
  grn_line_id   integer REFERENCES goods_receipt_lines (id),
  reason        text NOT NULL CHECK (reason IN ('damaged', 'over_received', 'short')),
  quantity      numeric(14, 2) NOT NULL CHECK (quantity > 0),
  note          text NOT NULL DEFAULT '',
  raised_at     timestamptz NOT NULL DEFAULT now(),
  raised_by     text REFERENCES auth_user (id),
  cleared_at    timestamptz,
  cleared_by    text REFERENCES auth_user (id),
  clear_note    text NOT NULL DEFAULT ''
);
CREATE INDEX purchase_follow_ups_line_idx ON purchase_follow_ups (po_line_id);
CREATE INDEX purchase_follow_ups_open_idx ON purchase_follow_ups (raised_at)
  WHERE cleared_at IS NULL;
-- A line is closed short at most once while the last short follow-up is open.
CREATE UNIQUE INDEX purchase_follow_ups_one_open_short ON purchase_follow_ups (po_line_id)
  WHERE reason = 'short' AND cleared_at IS NULL;
