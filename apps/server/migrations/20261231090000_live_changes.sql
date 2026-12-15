-- The change feed behind live updating screens (docs/live-updates.md).
--
-- One row per transaction that changed anything staff can see. Browsers follow this table,
-- and refetch what they are showing when it gains a row; it says nothing about what changed.
--
-- Keyed on the transaction so writers never wait for each other (a counter in a shared row
-- would make every write in the app queue up behind the last).
CREATE TABLE live_changes (
  txid bigint PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Clears what every browser has long since seen. Rows another transaction is clearing are
-- skipped, so this never waits.
CREATE FUNCTION prune_live_changes() RETURNS void LANGUAGE sql AS $$
  DELETE FROM live_changes WHERE txid IN (
    SELECT txid FROM live_changes WHERE at < now() - interval '5 minutes'
    FOR UPDATE SKIP LOCKED
  )
$$;

-- This runs in every write, so it does as little as it can: one insert per transaction, and
-- the clearing in about one transaction of 64 (it reads the whole table).
CREATE FUNCTION note_live_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  this_txid bigint := pg_current_xact_id()::text::bigint;
BEGIN
  INSERT INTO live_changes (txid) VALUES (this_txid) ON CONFLICT (txid) DO NOTHING;
  IF FOUND AND this_txid % 64 = 0 THEN
    PERFORM prune_live_changes();
  END IF;
  RETURN NULL;
END $$;

-- Tables whose changes no screen needs to hear about: sign-in sessions, derived search text,
-- bookkeeping, and the feed itself. `auth_user` is in the feed (the users screen lists it).
CREATE FUNCTION live_changes_ignores(table_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT table_name IN (
    'live_changes', '__alchemy_migrations', 'auth_account', 'auth_session',
    'auth_verification', 'orderline_import_keys', 'search_documents'
  )
$$;

-- Puts every other table in the feed. Run it again at the end of any migration that creates a
-- table (`SELECT track_live_changes();`); apps/server/test/live-changes.test.ts fails otherwise.
CREATE FUNCTION track_live_changes() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  untracked regclass;
BEGIN
  FOR untracked IN
    SELECT c.oid::regclass FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND NOT c.relispartition
      AND NOT live_changes_ignores(c.relname)
      AND NOT EXISTS (
        SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'live_change'
      )
  LOOP
    EXECUTE format(
      'CREATE TRIGGER live_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s
       FOR EACH STATEMENT EXECUTE FUNCTION note_live_change()', untracked);
  END LOOP;
END $$;

SELECT track_live_changes();
