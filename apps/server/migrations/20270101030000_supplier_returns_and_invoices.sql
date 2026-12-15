-- Supplier returns (OrderlineBOX PCKt001err, report PCKp062) and supplier invoice matching
-- (PCKt017 Allocate PO Invoice, report PCKp066 Unallocated Purchase Receipts).

-- Goods sent back to the supplier from a receipt line. Unless the goods are kept
-- (`retain_stock`, a return recorded for a credit while the goods stay in stock), the quantity
-- comes off the receipt's pallets and off the PO line's received quantity. With
-- `expect_replacement` the PO line reopens for the supplier to send them again; without it the
-- line keeps its state and a follow-up asks the supplier for credit.
CREATE TABLE supplier_returns (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grn_line_id         integer NOT NULL REFERENCES goods_receipt_lines (id),
  quantity            numeric(14, 2) NOT NULL CHECK (quantity > 0),
  retain_stock        boolean NOT NULL DEFAULT false,
  expect_replacement  boolean NOT NULL DEFAULT false,
  reason              text NOT NULL DEFAULT '',
  returned_on         date NOT NULL DEFAULT current_date,
  created_by          text REFERENCES auth_user (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (retain_stock AND expect_replacement))
);
CREATE INDEX supplier_returns_grn_line_idx ON supplier_returns (grn_line_id);
CREATE INDEX supplier_returns_returned_on_idx ON supplier_returns (returned_on);

-- A return asks the supplier for credit.
ALTER TABLE purchase_follow_ups DROP CONSTRAINT purchase_follow_ups_reason_check;
ALTER TABLE purchase_follow_ups ADD CONSTRAINT purchase_follow_ups_reason_check
  CHECK (reason IN ('damaged', 'over_received', 'short', 'returned'));

-- A supplier's invoice, matched to the receipts it bills. `entered` until accounting has
-- keyed it (`posted`, with the reference accounting gave it); a posted invoice no longer
-- changes. Nothing is sent to an accounting system from here (go-live questionnaire A5).
CREATE TABLE purchase_invoices (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_code  text NOT NULL REFERENCES suppliers (code) ON UPDATE CASCADE,
  -- The supplier's own invoice number.
  invoice_no     text NOT NULL CHECK (btrim(invoice_no) <> ''),
  internal_ref   text NOT NULL DEFAULT '',
  invoice_date   date NOT NULL,
  due_date       date,
  currency_code  text NOT NULL,
  notes          text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'entered' CHECK (status IN ('entered', 'posted')),
  posted_at      timestamptz,
  posted_by      text REFERENCES auth_user (id),
  posting_ref    text NOT NULL DEFAULT '',
  created_by     text REFERENCES auth_user (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (supplier_code, invoice_no)
);
CREATE INDEX purchase_invoices_date_idx ON purchase_invoices (invoice_date);

-- What an invoice bills: part or all of a receipt line (a split receipt is two allocations of
-- one line), or a charge with no receipt (a delivery charge, PCKt017d).
CREATE TABLE purchase_invoice_lines (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id   integer NOT NULL REFERENCES purchase_invoices (id) ON DELETE CASCADE,
  grn_line_id  integer REFERENCES goods_receipt_lines (id),
  quantity     numeric(14, 2) NOT NULL DEFAULT 0
                 CHECK (quantity >= 0 AND (grn_line_id IS NULL OR quantity > 0)),
  -- What the supplier invoiced, in the invoice's currency.
  value        numeric(14, 2) NOT NULL,
  -- The value of the quantity at the PO price when it was allocated; 0 for a charge.
  receipt_value numeric(14, 2) NOT NULL DEFAULT 0,
  description  text NOT NULL DEFAULT '',
  nominal      text NOT NULL DEFAULT ''
);
CREATE INDEX purchase_invoice_lines_invoice_idx ON purchase_invoice_lines (invoice_id);
CREATE INDEX purchase_invoice_lines_grn_line_idx ON purchase_invoice_lines (grn_line_id)
  WHERE grn_line_id IS NOT NULL;

SELECT track_live_changes();
