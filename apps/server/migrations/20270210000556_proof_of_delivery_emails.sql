-- Emailing the proof of delivery to the customer (docs/transport.md, "Emailing the proof of
-- delivery"; owner's decisions of 2026-12-29). Existing customers stay switched off, existing
-- deliveries have no customer's copy (so are never emailed), and existing emails are marked
-- as sent by hand.

-- The customer's switch: email it the signed proof of delivery when our driver confirms an
-- all-good delivery. Off unless someone switches it on.
ALTER TABLE customers ADD COLUMN email_proof_of_delivery boolean NOT NULL DEFAULT false;

-- The customer's copy of a delivery the driver confirmed in driver mode: the BOL number, when,
-- who received it and the signature, drawn by the phone without the photo, the location or the
-- driver's note. It is what the customer is emailed; the full receipt stays the despatch's proof
-- of delivery (despatch_proofs). Like a proof, the file is in object storage (storage_key) or,
-- with none, in the row (content). Recording the delivery again replaces it or, from a phone
-- that drew none, removes it.
CREATE TABLE delivery_customer_copies (
  despatch_no  integer PRIMARY KEY REFERENCES stop_deliveries (despatch_no) ON DELETE CASCADE,
  size_bytes   integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 1048576),
  content      bytea,
  storage_key  text UNIQUE CHECK (length(storage_key) BETWEEN 1 AND 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_customer_copies_one_copy CHECK (num_nonnulls(content, storage_key) = 1)
);

CREATE TRIGGER delivery_customer_copies_queue_file_purge
  AFTER DELETE OR UPDATE OF storage_key ON delivery_customer_copies
  FOR EACH ROW EXECUTE FUNCTION queue_file_purge();

-- An email RL One sent by itself (a proof of delivery once the driver confirmed it), rather
-- than one somebody pressed send on.
ALTER TABLE email_sends ADD COLUMN automatic boolean NOT NULL DEFAULT false;

SELECT track_live_changes();
