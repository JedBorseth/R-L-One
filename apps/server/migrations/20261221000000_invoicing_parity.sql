-- Invoicing parity with OrderlineBOX (SOPe002, PCKt007, PCKt013, PCKm012, SOPp016/SOPp043).
--
-- Despatch notes: the consignment's weights and volume, typed at despatch and shown on the
-- invoice (SOPe002 'Gross Weight', 'Net Weight', 'Volume'). Null = not recorded.
ALTER TABLE despatch_notes
  ADD COLUMN gross_weight numeric(12, 2) CHECK (gross_weight >= 0),
  ADD COLUMN net_weight   numeric(12, 2) CHECK (net_weight >= 0),
  ADD COLUMN volume       numeric(12, 3) CHECK (volume >= 0);

-- Invoices: a manual invoice's haulier and note number (PCKt007 'Haulier', 'Note No'), and
-- a credit note's own reference (PCKt013 'creditref'). Existing rows get empty strings.
ALTER TABLE invoices
  ADD COLUMN haulier    text NOT NULL DEFAULT '',
  ADD COLUMN note_no    text NOT NULL DEFAULT '',
  ADD COLUMN credit_ref text NOT NULL DEFAULT '';

-- Invoice lines: plussage (a percentage added to the price) and discount (a percentage off),
-- as on SOPe002. Goods = priced value x (1 + plussage/100) x (1 - discount/100). Existing
-- lines get 0 and keep their values.
-- price_credit marks a credit note line that credits a price difference (an overcharge) at
-- its own price instead of returning quantity: it does not use up the quantity left to credit.
ALTER TABLE invoice_lines
  ADD COLUMN plussage_pct numeric(7, 3) NOT NULL DEFAULT 0 CHECK (plussage_pct >= 0),
  ADD COLUMN discount_pct numeric(7, 3) NOT NULL DEFAULT 0
    CHECK (discount_pct >= 0 AND discount_pct <= 100),
  ADD COLUMN price_credit boolean NOT NULL DEFAULT false;

-- Filters of the invoice lookup (SERdeinvc): by sales order and by part.
CREATE INDEX invoices_sales_order_idx ON invoices (sales_order_no) WHERE sales_order_no IS NOT NULL;
CREATE INDEX invoice_lines_part_idx ON invoice_lines (part_id) WHERE part_id IS NOT NULL;

-- RL Packaging's own details for printed documents: one row, edited on Setup > Company.
CREATE TABLE company_settings (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  name               text NOT NULL DEFAULT '',
  address_lines      text[] NOT NULL DEFAULT '{}' CHECK (cardinality(address_lines) <= 4),
  city               text NOT NULL DEFAULT '',
  region             text NOT NULL DEFAULT '',
  postcode           text NOT NULL DEFAULT '',
  country            text NOT NULL DEFAULT '',
  phone              text NOT NULL DEFAULT '',
  email              text NOT NULL DEFAULT '',
  -- [{ "name": "GST", "number": "..." }, ...], printed in the order given.
  tax_registrations  jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(tax_registrations) = 'array'),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         text REFERENCES auth_user (id)
);
INSERT INTO company_settings (id, name) VALUES (true, 'RL Packaging');
