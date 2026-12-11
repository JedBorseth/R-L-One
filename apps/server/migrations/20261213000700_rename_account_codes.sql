-- Customer and supplier codes can be corrected.
--
-- OrderlineBOX keys every record on the account code, so a code typed wrong, or an account
-- that merges or renames, stays wrong (moving one spec to another account is its own admin
-- program). Every foreign key to customers(code) and suppliers(code) now cascades an update,
-- so `renameCustomer` / `renameSupplier` change a code everywhere in one statement.
-- See docs/orderline-departures.md ("Account codes can change").
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT conrelid::regclass AS tbl, conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE contype = 'f' AND confrelid IN ('customers'::regclass, 'suppliers'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s ON UPDATE CASCADE',
                   fk.tbl, fk.conname, fk.conname, fk.def);
  END LOOP;
END $$;
