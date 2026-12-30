-- A customer who won't pay an invoice without the signed bill of lading: its shipment invoices
-- can't be issued until the BOL has its proof of delivery (despatch_proofs). Existing customers
-- stay as they were: nothing is held.
ALTER TABLE customers ADD COLUMN signed_bol_required boolean NOT NULL DEFAULT false;
