-- Purchase order documents and housekeeping (OrderlineBOX PCKp005, PCKp045, PCKp023, PCKs016,
-- PCKs014).

-- A purchase order is locked once it has been printed for the supplier (OrderlineBOX
-- `orderslocked`): marked printed from the batch print, or marked sent. While locked its
-- header and lines cannot be changed; "Unlock printed PO" clears the lock, and the last
-- unlock is kept for the record.
ALTER TABLE purchase_orders
  ADD COLUMN printed_at   timestamptz,
  ADD COLUMN printed_by   text REFERENCES auth_user (id),
  ADD COLUMN unlocked_at  timestamptz,
  ADD COLUMN unlocked_by  text REFERENCES auth_user (id);

-- Orders sent before the lock existed are locked as of their first send.
UPDATE purchase_orders po
SET printed_at = s.sent_at, printed_by = s.sent_by
FROM (
  SELECT DISTINCT ON (po_no) po_no, sent_at, sent_by
  FROM purchase_order_sends ORDER BY po_no, id
) s
WHERE s.po_no = po.po_no;

CREATE INDEX purchase_orders_unprinted_idx ON purchase_orders (type, order_date)
  WHERE printed_at IS NULL;

-- Supplier quote requests (OrderlineBOX PCKt001dq and PCKp023): a buyer asks a supplier to
-- price an item, or anything described, at one or more quantities. RL One sends no email:
-- staff print the request or copy it, and record how it went. The reply's price for each
-- quantity is entered when it comes back.
CREATE TABLE supplier_requests (
  request_no     integer GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY,
  supplier_code  text NOT NULL REFERENCES suppliers (code) ON UPDATE CASCADE,
  spec_id        integer REFERENCES specs (id),
  description    text NOT NULL,
  notes          text NOT NULL DEFAULT '',
  -- When the buyer wants the reply by.
  reply_by       date,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     text REFERENCES auth_user (id),
  sent_at        timestamptz,
  sent_by        text REFERENCES auth_user (id),
  sent_method    text CHECK (sent_method IN ('email', 'phone', 'post', 'other')),
  sent_to        text NOT NULL DEFAULT '',
  replied_on     date,
  reply_note     text NOT NULL DEFAULT '',
  cancelled_at   timestamptz,
  CHECK ((sent_at IS NULL) = (sent_method IS NULL))
);
CREATE INDEX supplier_requests_supplier_idx ON supplier_requests (supplier_code, request_no);
CREATE INDEX supplier_requests_spec_idx ON supplier_requests (spec_id) WHERE spec_id IS NOT NULL;

-- The quantities a request asks prices for, and the supplier's price for each once replied.
CREATE TABLE supplier_request_breaks (
  request_no  integer NOT NULL REFERENCES supplier_requests (request_no) ON DELETE CASCADE,
  seq         integer NOT NULL CHECK (seq > 0),
  quantity    numeric(14, 2) NOT NULL CHECK (quantity > 0),
  unit_code   text NOT NULL DEFAULT 'EAC',
  price       numeric(14, 4) CHECK (price >= 0),
  PRIMARY KEY (request_no, seq)
);

-- System parameters (OrderlineBOX PCKs001) kept as one row. Lead times (PCKs014): days added
-- to today to propose a sales order line's due date and a purchase order line's due date.
-- Both are 0 at RL Packaging, which proposes nothing.
CREATE TABLE system_parameters (
  id                   boolean PRIMARY KEY DEFAULT true CHECK (id),
  sales_lead_days      integer NOT NULL DEFAULT 0 CHECK (sales_lead_days BETWEEN 0 AND 365),
  purchase_lead_days   integer NOT NULL DEFAULT 0 CHECK (purchase_lead_days BETWEEN 0 AND 365),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
INSERT INTO system_parameters (id) VALUES (true);

-- New tables join the live change feed (docs/live-updates.md).
SELECT track_live_changes();
