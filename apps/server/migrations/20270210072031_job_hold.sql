-- A job on hold: nobody starts it on the tablets until it is released (gap O-1). Jobs already
-- there are not on hold.
ALTER TABLE works_orders
  ADD COLUMN held_at timestamptz,
  ADD COLUMN held_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN hold_reason text,
  ADD CONSTRAINT works_orders_hold CHECK (
    (held_at IS NULL) = (hold_reason IS NULL) AND (held_at IS NOT NULL OR held_by IS NULL)
    AND btrim(hold_reason) <> '');
