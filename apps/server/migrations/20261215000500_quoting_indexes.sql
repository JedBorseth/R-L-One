-- Indexes for quoting list/filter/approval queries and price-increase impact/undo queries.

CREATE INDEX quotes_quote_date_idx ON quotes (quote_date DESC);
CREATE INDEX quotes_quote_type_idx ON quotes (quote_type);
CREATE INDEX quotes_submitted_idx ON quotes (approval_status) WHERE approval_status = 'submitted';

CREATE INDEX price_increases_kind_status_date_idx
  ON price_increases (kind, status, effective_date DESC);
CREATE INDEX price_increase_changes_book_idx
  ON price_increase_changes (book_code, id) WHERE target = 'price_book';

CREATE INDEX goods_receipts_received_on_idx ON goods_receipts (received_on);
CREATE INDEX goods_receipt_lines_grn_idx ON goods_receipt_lines (grn_no);
