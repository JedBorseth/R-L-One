-- Driver mode (docs/transport.md, "Driver mode"): the Driver role, and each delivery as the
-- driver recorded it at the door.

ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_role_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_role_check CHECK (role IN (
  'admin', 'manager', 'sales', 'estimating', 'production',
  'shopfloor', 'purchasing', 'accounts', 'readonly', 'driver'
));

-- One per despatch: who signed, how it went and where. The signature and photo go into the
-- despatch's proof of delivery (despatch_proofs). Recording it again replaces it.
CREATE TABLE stop_deliveries (
  despatch_no     integer PRIMARY KEY REFERENCES despatch_notes (despatch_no),
  trip_no         integer REFERENCES trips (trip_no) ON DELETE SET NULL,
  outcome         text NOT NULL CHECK (outcome IN ('delivered', 'short', 'damaged', 'refused')),
  receiver_name   text NOT NULL CHECK (length(receiver_name) BETWEEN 1 AND 100),
  note            text NOT NULL DEFAULT '',
  latitude        numeric(9, 6),
  longitude       numeric(9, 6),
  -- When it was signed, by the phone's clock (it may be sent later, from the queue).
  captured_at     timestamptz NOT NULL,
  recorded_by     text REFERENCES auth_user (id),
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  -- The phone's key for this capture: a retry with the same key changes nothing.
  idempotency_key text NOT NULL UNIQUE,
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (outcome = 'delivered' OR note <> '')
);
