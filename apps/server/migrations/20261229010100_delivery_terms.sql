-- How goods reach the customer (docs/transport.md): the delivery method, the window the
-- customer takes deliveries in, the freight terms printed on the bill of lading, and whether
-- the driver phones ahead. Set on the customer and copied onto each despatch, where it can be
-- changed. Our own truck is the default: most deliveries go on it.

ALTER TABLE customers
  ADD COLUMN delivery_method text NOT NULL DEFAULT 'own_truck'
    CHECK (delivery_method IN ('own_truck', 'carrier', 'pickup')),
  ADD COLUMN delivery_window text NOT NULL DEFAULT 'any'
    CHECK (delivery_window ~ '^(any|am|pm|([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9])$'),
  ADD COLUMN freight_terms text NOT NULL DEFAULT 'prepaid'
    CHECK (freight_terms IN ('prepaid', 'collect', 'third_party')),
  ADD COLUMN call_ahead boolean NOT NULL DEFAULT false,
  ADD COLUMN call_ahead_note text NOT NULL DEFAULT '';

ALTER TABLE despatch_notes
  ADD COLUMN delivery_method text NOT NULL DEFAULT 'own_truck'
    CHECK (delivery_method IN ('own_truck', 'carrier', 'pickup')),
  ADD COLUMN delivery_window text NOT NULL DEFAULT 'any'
    CHECK (delivery_window ~ '^(any|am|pm|([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9])$'),
  ADD COLUMN freight_terms text NOT NULL DEFAULT 'prepaid'
    CHECK (freight_terms IN ('prepaid', 'collect', 'third_party')),
  ADD COLUMN call_ahead boolean NOT NULL DEFAULT false,
  ADD COLUMN call_ahead_note text NOT NULL DEFAULT '';

-- Despatches made before this kept the carrier only as free text. Read the method from it
-- the way the reference app does: "pickup" means the customer collected, any other name a
-- carrier, and an empty haulier (or one naming RL Packaging) our own truck.
UPDATE despatch_notes
SET delivery_method = CASE
  WHEN haulier ~* 'pick\s*-?\s*up|collect' THEN 'pickup'
  WHEN btrim(haulier) = '' OR haulier ~* '(^|\W)(own|r\s*&\s*l|rl packaging|our truck|company truck)(\W|$)'
    THEN 'own_truck'
  ELSE 'carrier'
END;
