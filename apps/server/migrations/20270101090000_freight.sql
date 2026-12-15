-- Freight on a despatch (docs/transport.md, "Freight"): OrderlineBOX's delivery charge,
-- worked out from the delivery code (PCKm017), the zone of the delivery post code (PCKm020,
-- PCKm027) or the default delivery cost per pallet (PCKm019), for accounts that tick Apply
-- Delivery Charge. How RL Packaging charges freight is still the owner's decision
-- (go-live questionnaire A14, D3), so the method starts at 'none' and no invoice changes
-- until someone picks one on Setup > Freight.

-- One row: the method and PCKm019's default delivery costs (pallet cost and stack quantity
-- for single and double wall, and the standard pallet size in inches).
CREATE TABLE freight_settings (
  id                boolean PRIMARY KEY DEFAULT true CHECK (id),
  method            text NOT NULL DEFAULT 'none'
                      CHECK (method IN ('none', 'delivery_code', 'zone', 'default_cost')),
  single_wall_cost  numeric(12, 2) NOT NULL DEFAULT 0 CHECK (single_wall_cost >= 0),
  double_wall_cost  numeric(12, 2) NOT NULL DEFAULT 0 CHECK (double_wall_cost >= 0),
  single_wall_qty   integer NOT NULL DEFAULT 0 CHECK (single_wall_qty >= 0),
  double_wall_qty   integer NOT NULL DEFAULT 0 CHECK (double_wall_qty >= 0),
  pallet_length_in  numeric(6, 1) NOT NULL DEFAULT 0 CHECK (pallet_length_in >= 0),
  pallet_width_in   numeric(6, 1) NOT NULL DEFAULT 0 CHECK (pallet_width_in >= 0),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
INSERT INTO freight_settings DEFAULT VALUES;

-- PCKm020 Delivery Post Codes: a post code (a Canadian postal code or US ZIP code, or the
-- start of one when all_codes is set) mapped to a zone, with its own delivery price when it
-- has one, and a colour for the schedules. Stored upper case without spaces.
CREATE TABLE delivery_post_codes (
  postcode     text PRIMARY KEY CHECK (postcode ~ '^[A-Z0-9]{1,10}$'),
  all_codes    boolean NOT NULL DEFAULT false,
  zone_code    text NOT NULL,
  zone_k       text GENERATED ALWAYS AS ('zone') STORED,
  price        numeric(12, 2) CHECK (price >= 0),
  price_unit   text,
  unit_k       text GENERATED ALWAYS AS ('unit') STORED,
  colour       text CHECK (colour IN ('orange', 'pink', 'yellow', 'green', 'purple', 'red',
                                      'blue')),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (zone_k, zone_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (unit_k, price_unit) REFERENCES reference_codes (kind, code),
  CHECK ((price IS NULL) = (price_unit IS NULL))
);

-- The freight line on a despatch: how it was worked out ('manual' when staff typed it), what
-- the invoice line says and the amount. The invoice line is kept so the freight can be
-- changed or removed while the invoice is pending.
ALTER TABLE despatch_notes
  ADD COLUMN freight_method text
    CHECK (freight_method IN ('delivery_code', 'zone', 'default_cost', 'manual')),
  ADD COLUMN freight_description text,
  ADD COLUMN freight_amount numeric(14, 2) CHECK (freight_amount >= 0),
  ADD COLUMN freight_invoice_line_id integer REFERENCES invoice_lines (id) ON DELETE SET NULL,
  ADD CONSTRAINT despatch_notes_freight_check
    CHECK ((freight_amount IS NULL) = (freight_method IS NULL)
           AND (freight_amount IS NULL) = (freight_description IS NULL));

-- Both new tables are shown on Setup > Freight (docs/live-updates.md).
SELECT track_live_changes();
