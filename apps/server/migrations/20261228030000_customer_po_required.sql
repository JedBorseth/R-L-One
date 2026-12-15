-- A customer can ask for its purchase order number on every order (quote-to-invoice gap 2.7).
-- Order entry warns when the flag is set and the PO is left empty. Existing customers start
-- without the flag, so nothing changes for them until staff set it.
ALTER TABLE customers
  ADD COLUMN po_required boolean NOT NULL DEFAULT false;
