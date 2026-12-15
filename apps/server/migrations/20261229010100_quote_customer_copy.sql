-- The customer's copy of a quote carries what rl-erp's quote PDF does (a copy of the plant's
-- paper quote form; docs/quoting.md, "The customer's copy"). Existing quotes take the
-- defaults: no refs, priced each, every break shown, no delivered price, the customer's
-- default delivery address, and no note, attention, instructions or signer.

ALTER TABLE quotes
  -- Per item: our item number, the customer's part number, how the box is joined, the print.
  ADD COLUMN our_ref text NOT NULL DEFAULT '',
  ADD COLUMN your_ref text NOT NULL DEFAULT '',
  ADD COLUMN join_type text NOT NULL DEFAULT '',
  ADD COLUMN printed text NOT NULL DEFAULT '',
  -- Prices print each, or per thousand.
  ADD COLUMN price_unit text NOT NULL DEFAULT 'each' CHECK (price_unit IN ('each', 'per_m')),
  -- Ship to: one of the customer's delivery addresses; null = its default (else the account).
  ADD COLUMN ship_to_address_id integer REFERENCES delivery_addresses (id) ON DELETE SET NULL,
  -- Breaks left off the copy, by quantity (they follow the quantity like manual prices).
  ADD COLUMN copy_hidden_quantities numeric(14, 2)[] NOT NULL DEFAULT '{}',
  ADD COLUMN copy_show_delivered boolean NOT NULL DEFAULT false,
  ADD COLUMN copy_note text NOT NULL DEFAULT '',
  ADD COLUMN copy_attention text NOT NULL DEFAULT '',
  ADD COLUMN copy_special_instructions text NOT NULL DEFAULT '',
  ADD COLUMN copy_approved_by text NOT NULL DEFAULT '';

-- The delivered price per piece: the unit price plus freight per piece, rounded as a unit
-- price (rl-erp's unitPriceFreight). Null when the quote prices no freight.
ALTER TABLE quote_breaks ADD COLUMN delivered_unit_price numeric(14, 4);
