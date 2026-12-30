-- Which of a quote's two prices the customer's copy gives, on a quote with a second one (a
-- partition priced assembled and not). Quotes so far printed both.
ALTER TABLE quotes
  ADD COLUMN copy_prices text NOT NULL DEFAULT 'both'
    CHECK (copy_prices IN ('both', 'own', 'other'));

-- Suppliers price roll stock by the ton, so a quote request can ask for it and its reply can be
-- used on a quote (apps/web/src/lib/supplier-price.ts).
INSERT INTO reference_codes (kind, code, description, attributes, sort_order) VALUES
  ('unit', 'TON', 'Ton (2,000 lb)', '{"unitType":"weight","perValue":1}', 11),
  ('unit', 'TNE', 'Tonne (1,000 kg)', '{"unitType":"weight","perValue":1}', 12)
ON CONFLICT (kind, code) DO NOTHING;

-- The freight zone rate card (docs/transport.md, "The zone rate card"; decision D30): what a
-- delivery to each zone (Setup > Codes) costs, by how many pallets it is. Freight proposed on
-- quotes and orders is worked out from it; nothing is priced from it until zones are entered.
CREATE TABLE freight_zones (
  zone_code   text PRIMARY KEY,
  zone_k      text GENERATED ALWAYS AS ('zone') STORED,
  -- What a rate is for: each pallet, or the whole trip.
  rate_per    text NOT NULL DEFAULT 'pallet' CHECK (rate_per IN ('pallet', 'trip')),
  minimum     numeric(12, 2) NOT NULL DEFAULT 0 CHECK (minimum >= 0),
  -- Cities in the zone, as typed; used when no post code entry covers the address.
  cities      text[] NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (zone_k, zone_code) REFERENCES reference_codes (kind, code)
);

-- A zone's rates from a number of pallets up, CAD; a service with no rate is not offered.
CREATE TABLE freight_zone_rates (
  zone_code     text NOT NULL REFERENCES freight_zones (zone_code) ON DELETE CASCADE,
  from_pallets  integer NOT NULL CHECK (from_pallets BETWEEN 1 AND 999),
  standard      numeric(12, 2) CHECK (standard >= 0),
  heavy         numeric(12, 2) CHECK (heavy >= 0),
  rush          numeric(12, 2) CHECK (rush >= 0),
  PRIMARY KEY (zone_code, from_pallets),
  CHECK (num_nonnulls(standard, heavy, rush) > 0)
);

-- Fuel on top of every zone rate, and the rate card as a way to work out a shipment's freight.
ALTER TABLE freight_settings
  ADD COLUMN fuel_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (fuel_pct BETWEEN 0 AND 100),
  DROP CONSTRAINT freight_settings_method_check,
  ADD CONSTRAINT freight_settings_method_check
    CHECK (method IN ('none', 'delivery_code', 'zone', 'default_cost', 'rate_card'));
ALTER TABLE despatch_notes
  DROP CONSTRAINT despatch_notes_freight_method_check,
  ADD CONSTRAINT despatch_notes_freight_method_check
    CHECK (freight_method IN ('delivery_code', 'zone', 'default_cost', 'rate_card', 'manual'));

INSERT INTO change_history_tables (table_name, label_column) VALUES
  ('freight_zones', 'zone_code'),
  ('freight_zone_rates', '($1->>''zone_code'') || '' from '' || ($1->>''from_pallets'')');

SELECT track_live_changes();
SELECT track_change_history();
