-- Files move to object storage (docs/attachments.md): a Cloudflare R2 bucket keeps the
-- content of new attachments and proofs of delivery, and the row keeps the object's key.
-- Files saved before the bucket, and those the demo seed writes, stay in `content`, so a
-- row holds its file one way or the other, never both.
ALTER TABLE attachments
  ALTER COLUMN content DROP NOT NULL,
  ADD COLUMN storage_key text UNIQUE CHECK (length(storage_key) BETWEEN 1 AND 200),
  ADD CONSTRAINT attachments_one_copy CHECK (num_nonnulls(content, storage_key) = 1);

-- Files in the bucket can be far larger than the 10 MB a row could hold: up to 90 MB, under
-- the 100 MB a request to a Worker may carry. A file kept in the row is still at most 10 MB.
ALTER TABLE attachments
  DROP CONSTRAINT attachments_size_bytes_check,
  ADD CONSTRAINT attachments_size_bytes_check CHECK (
    size_bytes BETWEEN 1 AND 94371840 AND (content IS NULL OR size_bytes <= 10485760)
  );

ALTER TABLE despatch_proofs
  ALTER COLUMN content DROP NOT NULL,
  ADD COLUMN storage_key text UNIQUE CHECK (length(storage_key) BETWEEN 1 AND 200),
  ADD CONSTRAINT despatch_proofs_one_copy CHECK (num_nonnulls(content, storage_key) = 1);

-- Objects to delete from the bucket once `purge_after` has passed. A file is not deleted from
-- the bucket when its row goes, but 30 days later: a database restored to before the delete
-- (Neon keeps 7 days of history) still finds every file it names. The triggers below queue a
-- file whenever a row stops naming it, whatever removed the row (a delete, a cascade from its
-- record, a replaced proof of delivery), and the backend empties the queue as it goes.
CREATE TABLE file_purges (
  storage_key  text PRIMARY KEY CHECK (length(storage_key) BETWEEN 1 AND 200),
  purge_after  timestamptz NOT NULL DEFAULT now() + interval '30 days'
);

CREATE INDEX file_purges_due_idx ON file_purges (purge_after);

CREATE FUNCTION queue_file_purge() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.storage_key IS NOT NULL
     AND (TG_OP = 'DELETE' OR NEW.storage_key IS DISTINCT FROM OLD.storage_key) THEN
    INSERT INTO file_purges (storage_key) VALUES (OLD.storage_key)
    ON CONFLICT (storage_key) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER attachments_queue_file_purge
  AFTER DELETE OR UPDATE OF storage_key ON attachments
  FOR EACH ROW EXECUTE FUNCTION queue_file_purge();

CREATE TRIGGER despatch_proofs_queue_file_purge
  AFTER DELETE OR UPDATE OF storage_key ON despatch_proofs
  FOR EACH ROW EXECUTE FUNCTION queue_file_purge();

-- Put the new table in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
