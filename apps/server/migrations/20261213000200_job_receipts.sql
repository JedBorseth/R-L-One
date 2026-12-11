-- Finished goods from a job are received explicitly, not by booking a pseudo operation.
--
-- OrderlineBOX brackets every routing with two pseudo machines: ISM (issue material) and
-- BTS (book to stock). Booking quantity against BTS was how finished stock reached a
-- pallet. Material issues already have their own table; finished goods now do too, and the
-- pseudo machines, their operations and their operation codes go.
-- See docs/orderline-departures.md ("Routing holds machine steps only").

CREATE TABLE job_receipts (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no            integer NOT NULL REFERENCES works_orders (wo_no),
  quantity         numeric(14, 2) NOT NULL CHECK (quantity > 0),
  unit_cost        numeric(14, 4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  received_at      timestamptz NOT NULL DEFAULT now(),
  notes            text NOT NULL DEFAULT '',
  -- A retried receipt with the same key returns the first one instead of adding stock again.
  idempotency_key  text UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_receipts_wo_idx ON job_receipts (wo_no);

-- The receipt that put a pallet into stock (replaces matching the movement's reference text).
ALTER TABLE pallets ADD COLUMN source_job_receipt_id integer REFERENCES job_receipts (id);
CREATE INDEX pallets_job_receipt_idx ON pallets (source_job_receipt_id)
  WHERE source_job_receipt_id IS NOT NULL;

-- Carry BTS bookings over as receipts, linked to the pallets they created.
DO $$
DECLARE
  b record;
  receipt_id integer;
BEGIN
  FOR b IN
    SELECT pb.id, o.wo_no, pb.good_qty, pb.booked_at, pb.notes
    FROM production_bookings pb JOIN job_operations o ON o.id = pb.job_operation_id
    WHERE o.operation_code = 'BTS' AND pb.good_qty > 0
    ORDER BY pb.id
  LOOP
    INSERT INTO job_receipts (wo_no, quantity, received_at, notes)
    VALUES (b.wo_no, b.good_qty, b.booked_at, b.notes)
    RETURNING id INTO receipt_id;
    UPDATE pallets SET source_job_receipt_id = receipt_id
    WHERE id IN (SELECT m.pallet_id FROM stock_movements m
                 WHERE m.type = 'production_receipt'
                   AND m.reference = 'WO ' || b.wo_no || ' booking ' || b.id);
    UPDATE job_receipts
    SET unit_cost = coalesce((SELECT max(unit_cost) FROM pallets
                              WHERE source_job_receipt_id = receipt_id), 0)
    WHERE id = receipt_id;
  END LOOP;
END $$;

-- Drop the pseudo operations (one statement, so corrections go with what they correct).
DELETE FROM production_bookings
WHERE job_operation_id IN (SELECT id FROM job_operations
                           WHERE operation_code IN ('ISM', 'BTS') OR machine_code IN ('ISM', 'BTS'));
DELETE FROM job_operations WHERE operation_code IN ('ISM', 'BTS') OR machine_code IN ('ISM', 'BTS');
DELETE FROM spec_route_ops WHERE operation_code IN ('ISM', 'BTS') OR machine_code IN ('ISM', 'BTS');
DELETE FROM style_route_ops WHERE operation_code IN ('ISM', 'BTS') OR machine_code IN ('ISM', 'BTS');
DELETE FROM calendar_days WHERE machine_code IN ('ISM', 'BTS');
UPDATE machines SET planning_resource_code = NULL WHERE planning_resource_code IN ('ISM', 'BTS');
DELETE FROM machines WHERE code IN ('ISM', 'BTS');
UPDATE machines SET operation_code = NULL WHERE operation_code IN ('ISM', 'BTS');
DELETE FROM reference_codes WHERE kind = 'operation_code' AND code IN ('ISM', 'BTS');
