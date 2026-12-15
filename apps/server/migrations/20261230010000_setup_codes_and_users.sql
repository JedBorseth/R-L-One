-- Setup codes and users: the set-up fields OrderlineBOX keeps that RL One did not.
--
-- * One default warehouse and one default cost centre (`isDefault` in their attributes);
--   the server keeps exactly one active code of each kind marked, and this index makes a
--   second impossible.
-- * Supplier contracts per outside process (OrderlineBOX `WIPm007l`): who does the process,
--   at what cost per unit, which supplier is preferred, and any blanket PO.
-- * A short name on delivery addresses (OrderlineBOX `shortname`).
-- * Per-user preferences and restricted access hours (OrderlineBOX `UTLm001`).

CREATE UNIQUE INDEX reference_codes_one_default_idx ON reference_codes (kind)
  WHERE kind IN ('warehouse', 'cost_centre') AND attributes @> '{"isDefault": true}';

-- Where codes of those kinds exist but none is the default, the first active one becomes it.
UPDATE reference_codes r
SET attributes = r.attributes || '{"isDefault": true}', updated_at = now()
FROM (
  SELECT DISTINCT ON (kind) kind, code
  FROM reference_codes
  WHERE kind IN ('warehouse', 'cost_centre') AND active
  ORDER BY kind, sort_order, code
) first
WHERE r.kind = first.kind AND r.code = first.code
  AND NOT EXISTS (
    SELECT 1 FROM reference_codes d
    WHERE d.kind = first.kind AND d.attributes @> '{"isDefault": true}'
  );

CREATE TABLE outside_process_contracts (
  process_code   text NOT NULL,
  process_k      text GENERATED ALWAYS AS ('outside_process') STORED,
  supplier_code  text NOT NULL REFERENCES suppliers (code) ON UPDATE CASCADE,
  -- Cost per `unit_code` (each, per 1000, a lot), in the supplier's currency.
  cost           numeric(14, 4) NOT NULL CHECK (cost >= 0),
  unit_code      text NOT NULL,
  unit_k         text GENERATED ALWAYS AS ('unit') STORED,
  preferred      boolean NOT NULL DEFAULT false,
  -- The supplier's blanket order this work is called off against, if any.
  blanket_po     text NOT NULL DEFAULT '',
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (process_code, supplier_code),
  FOREIGN KEY (process_k, process_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (unit_k, unit_code) REFERENCES reference_codes (kind, code)
);
CREATE UNIQUE INDEX outside_process_contracts_preferred_idx
  ON outside_process_contracts (process_code) WHERE preferred;
CREATE INDEX outside_process_contracts_supplier_idx ON outside_process_contracts (supplier_code);

ALTER TABLE delivery_addresses ADD COLUMN short_name text NOT NULL DEFAULT '';

CREATE TABLE staff_preferences (
  user_id                 text PRIMARY KEY REFERENCES auth_user (id) ON DELETE CASCADE,
  default_location_code   text,
  default_location_k      text GENERATED ALWAYS AS ('location') STORED,
  sales_coordinator_code  text,
  sales_coordinator_k     text GENERATED ALWAYS AS ('sales_coordinator') STORED,
  -- Open the print dialog as soon as a document is ready ("view prints immediately").
  print_immediately       boolean NOT NULL DEFAULT false,
  -- Restricted access: the user may use RL One only between these times of day, in the
  -- plant's time zone. Both or neither; `access_from` > `access_until` runs past midnight.
  access_from             time,
  access_until            time,
  updated_by              text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CHECK ((access_from IS NULL) = (access_until IS NULL)),
  CHECK (access_from IS DISTINCT FROM access_until OR access_from IS NULL),
  FOREIGN KEY (default_location_k, default_location_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (sales_coordinator_k, sales_coordinator_code)
    REFERENCES reference_codes (kind, code)
);
