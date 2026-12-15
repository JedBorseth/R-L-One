-- The buyer's part of a job (docs/quote-to-invoice-gaps.md 3.5, 3.6).
--
-- A purchase order can be marked sent: each time it goes to the supplier is logged here with
-- how it went, to whom and who sent it, as quote_sends does for quotes.
CREATE TABLE purchase_order_sends (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_no       integer NOT NULL REFERENCES purchase_orders (po_no),
  method      text NOT NULL CHECK (method IN ('email', 'phone', 'post', 'other')),
  -- An email address, a name or a number as typed; may be empty.
  sent_to     text NOT NULL DEFAULT '',
  note        text NOT NULL DEFAULT '',
  sent_at     timestamptz NOT NULL DEFAULT now(),
  sent_by     text REFERENCES auth_user (id)
);

CREATE INDEX purchase_order_sends_po_idx ON purchase_order_sends (po_no, id);

-- A goods receipt booked by mistake can be cancelled while what it put into stock is
-- untouched. The receipt and its lines are kept for the record; a cancelled receipt counts
-- for nothing (its quantities are taken back off the PO lines, its pallets emptied).
ALTER TABLE goods_receipts
  ADD COLUMN cancelled_at   timestamptz,
  ADD COLUMN cancelled_by   text REFERENCES auth_user (id),
  ADD COLUMN cancel_reason  text NOT NULL DEFAULT '';
