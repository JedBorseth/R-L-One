-- Addresses with a city, province/state and country, and tax by where goods are shipped.
--
-- OrderlineBOX keeps an address as four free lines and a post code, and one tax code per
-- customer. Canadian sales tax depends on the province goods are delivered to, which free
-- lines cannot tell. Every address gets `city`, `region` (province or state, two letters)
-- and `country` (ISO 3166 alpha-2); a delivery address can carry its own tax code, which
-- wins over the customer's. See docs/orderline-departures.md ("Addresses and tax").

ALTER TABLE customers
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN region text NOT NULL DEFAULT '' CHECK (region ~ '^([A-Z]{2})?$'),
  ADD COLUMN country text NOT NULL DEFAULT 'CA' CHECK (country ~ '^[A-Z]{2}$');

ALTER TABLE delivery_addresses
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN region text NOT NULL DEFAULT '' CHECK (region ~ '^([A-Z]{2})?$'),
  ADD COLUMN country text NOT NULL DEFAULT 'CA' CHECK (country ~ '^[A-Z]{2}$'),
  ADD COLUMN tax_code text,
  ADD COLUMN tax_k text GENERATED ALWAYS AS ('tax_code') STORED,
  ADD FOREIGN KEY (tax_k, tax_code) REFERENCES reference_codes (kind, code);

ALTER TABLE suppliers
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN region text NOT NULL DEFAULT '' CHECK (region ~ '^([A-Z]{2})?$'),
  ADD COLUMN country text NOT NULL DEFAULT 'CA' CHECK (country ~ '^[A-Z]{2}$');

ALTER TABLE supplier_addresses
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN region text NOT NULL DEFAULT '' CHECK (region ~ '^([A-Z]{2})?$'),
  ADD COLUMN country text NOT NULL DEFAULT 'CA' CHECK (country ~ '^[A-Z]{2}$');
