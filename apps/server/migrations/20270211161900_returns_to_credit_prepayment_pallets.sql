-- Goods that came back wait on accounts' list until they are credited, or somebody says why they
-- need no credit (docs/transport.md, "Deliveries with a problem"). Returns recorded so far with no
-- credit note go on the list: nobody has said whether they need one.
ALTER TABLE customer_returns
  ADD COLUMN no_credit_reason text NOT NULL DEFAULT '',
  ADD COLUMN no_credit_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN no_credit_at timestamptz,
  ADD CHECK ((no_credit_at IS NULL) = (no_credit_reason = ''));

-- How many of a pro forma customer's first orders are paid for before they ship; null is every
-- order (docs/sales.md, "Prepayment"). Customers already on pro forma pay for every order, as the
-- status says, so their open orders wait for a payment to be recorded from here on.
ALTER TABLE customers
  ADD COLUMN prepay_orders integer CHECK (prepay_orders BETWEEN 1 AND 99);

-- The number a customer gets when it is put on pro forma from here on (Setup, Company).
ALTER TABLE company_settings
  ADD COLUMN prepay_orders_default integer NOT NULL DEFAULT 2
    CHECK (prepay_orders_default BETWEEN 1 AND 99);

-- Payments taken against an order before it ships. They release the order's shipments and are not
-- accounting entries: QuickBooks holds the money.
CREATE TABLE order_payments (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_no      integer NOT NULL REFERENCES sales_orders (order_no) ON DELETE CASCADE,
  received_on   date NOT NULL,
  -- 0 releases the order without a payment; the note says why.
  amount        numeric(14, 2) NOT NULL CHECK (amount >= 0),
  reference     text NOT NULL DEFAULT '',
  note          text NOT NULL DEFAULT '',
  created_by    text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz,
  removed_by    text REFERENCES auth_user (id) ON DELETE SET NULL,
  removed_reason text NOT NULL DEFAULT '',
  CHECK (amount > 0 OR note <> '')
);
CREATE INDEX order_payments_order_idx ON order_payments (order_no);
SELECT record_history('order_payments', 'sales_orders', 'order_no');

-- What accounts did about the empty pallets a driver collected on a BOL (docs/empty-pallets.md):
-- a credit note, or why none is due. `quantity` is what was collected when they decided, so a
-- count changed afterwards comes back to them. Collections made so far wait to be looked at.
CREATE TABLE pallet_credits (
  despatch_no     integer PRIMARY KEY REFERENCES despatch_notes (despatch_no) ON DELETE CASCADE,
  quantity        integer NOT NULL CHECK (quantity > 0),
  credit_note_id  integer REFERENCES invoices (id) ON DELETE CASCADE,
  reason          text NOT NULL DEFAULT '',
  settled_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  settled_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((credit_note_id IS NULL) = (reason <> ''))
);
CREATE INDEX pallet_credits_credit_note_idx ON pallet_credits (credit_note_id)
  WHERE credit_note_id IS NOT NULL;
SELECT record_history('pallet_credits', 'despatch_notes', 'despatch_no');

SELECT track_live_changes();
