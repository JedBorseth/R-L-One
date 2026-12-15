-- PCKt007 / PCKt013: manual invoices that also despatch, and credit notes that return goods.
-- invoice_line_pallets records the pallets a line issued stock from (manual invoice, not
-- invoice-only) or put returned goods on (credit note with return goods), so a void can put
-- the stock back.
ALTER TABLE invoices ADD COLUMN invoice_only boolean NOT NULL DEFAULT true;

CREATE TABLE invoice_line_pallets (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_line_id integer NOT NULL REFERENCES invoice_lines (id) ON DELETE CASCADE,
  pallet_id integer NOT NULL REFERENCES pallets (id),
  quantity numeric(14, 2) NOT NULL CHECK (quantity > 0)
);
CREATE INDEX invoice_line_pallets_line ON invoice_line_pallets (invoice_line_id);
CREATE INDEX invoice_line_pallets_pallet ON invoice_line_pallets (pallet_id);
