-- The pending invoice a return's goods came off before it was issued: the return then needs no
-- credit, until the invoice bills them again. Null when somebody said it needs none.
ALTER TABLE customer_returns
  ADD COLUMN taken_off_invoice_id integer REFERENCES invoices (id),
  ADD CHECK (taken_off_invoice_id IS NULL OR no_credit_at IS NOT NULL);
