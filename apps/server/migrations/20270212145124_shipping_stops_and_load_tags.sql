-- What has to happen before a customer's goods leave, and what their driver should know, kept on
-- the customer and on a delivery address (docs/transport.md, "Before it ships"). Either one asking
-- is enough; a delivery address's note for the driver wins over the customer's.
ALTER TABLE customers
  ADD COLUMN notify_before_shipping boolean NOT NULL DEFAULT false,
  ADD COLUMN invoice_before_shipping boolean NOT NULL DEFAULT false,
  ADD COLUMN driver_note text NOT NULL DEFAULT '';
ALTER TABLE delivery_addresses
  ADD COLUMN notify_before_shipping boolean NOT NULL DEFAULT false,
  ADD COLUMN invoice_before_shipping boolean NOT NULL DEFAULT false,
  ADD COLUMN driver_note text NOT NULL DEFAULT '';

-- What whoever shipped it said was done first, and the BOL's own note for the driver: on the trip
-- sheet and in driver mode, never on the BOL or the invoice.
ALTER TABLE despatch_notes
  ADD COLUMN customer_notified boolean NOT NULL DEFAULT false,
  ADD COLUMN invoice_sent_first boolean NOT NULL DEFAULT false,
  ADD COLUMN driver_note text NOT NULL DEFAULT '';
ALTER TABLE draft_despatches ADD COLUMN driver_note text NOT NULL DEFAULT '';

-- How a line's quantity sits on its pallets, "3 x 3,200, 1 x 3,204": [{pallets, quantity}], as
-- typed. Empty when nobody typed one; the stock pallets it was taken from then say.
ALTER TABLE despatch_lines ADD COLUMN pallet_groups jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE draft_despatch_lines ADD COLUMN pallet_groups jsonb NOT NULL DEFAULT '[]'::jsonb;

-- What an invoice for goods going to the United States says of where they were made and by whom.
-- Blank prints nothing.
ALTER TABLE company_settings
  ADD COLUMN us_invoice_origin text NOT NULL DEFAULT 'Product of Canada',
  ADD COLUMN us_invoice_maker text NOT NULL DEFAULT '';
UPDATE company_settings SET us_invoice_maker = 'Manufactured by ' || name;
