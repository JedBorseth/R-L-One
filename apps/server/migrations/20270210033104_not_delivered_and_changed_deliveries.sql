-- Loads that came back undelivered, and correcting a delivery record (docs/transport.md, "Not
-- delivered" and "Changing a delivery"). Existing trips and deliveries are unchanged: no stop is
-- marked undelivered, and `delivery_history` starts empty.

-- Delivery records kept beside the one that stands (stop_deliveries, one per BOL): an attempt
-- that was not delivered, and each record as it was before it was changed (replaced_at). Not tied
-- to a trip: trip_no is null for a delivery on none of ours.
CREATE TABLE delivery_history (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  despatch_no     integer NOT NULL REFERENCES despatch_notes (despatch_no),
  trip_no         integer REFERENCES trips (trip_no) ON DELETE SET NULL,
  outcome         text NOT NULL
                    CHECK (outcome IN ('delivered', 'short', 'damaged', 'refused', 'not_delivered')),
  receiver_name   text NOT NULL DEFAULT '',
  -- What was wrong or, not delivered, why.
  note            text NOT NULL DEFAULT '',
  latitude        numeric(9, 6),
  longitude       numeric(9, 6),
  captured_at     timestamptz NOT NULL,
  recorded_by     text REFERENCES auth_user (id),
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  -- The phone's key for the capture, so one sent again after it was changed is still known.
  idempotency_key text,
  -- When it was changed, by whom and why. Null: an attempt that stands.
  replaced_at     timestamptz,
  replaced_by     text REFERENCES auth_user (id),
  replaced_reason text NOT NULL DEFAULT '',
  -- Its signed receipt, moved here when it stopped being the BOL's proof of delivery: in object
  -- storage (receipt storage_key) or, with none, in the row (content). Neither: none to keep.
  size_bytes      integer CHECK (size_bytes > 0),
  content         bytea,
  storage_key     text CHECK (length(storage_key) BETWEEN 1 AND 200),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (outcome <> 'not_delivered' OR note <> ''),
  -- Only an attempt stands here; a delivery that stands is in stop_deliveries.
  CHECK (outcome = 'not_delivered' OR replaced_at IS NOT NULL),
  CHECK (num_nonnulls(content, storage_key) = CASE WHEN size_bytes IS NULL THEN 0 ELSE 1 END)
);
CREATE INDEX delivery_history_despatch_idx ON delivery_history (despatch_no, id);
CREATE INDEX delivery_history_key_idx ON delivery_history (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX delivery_history_storage_key_idx ON delivery_history (storage_key)
  WHERE storage_key IS NOT NULL;

-- A stop that was not delivered keeps its place on its trip, with the attempt that says why, and
-- its BOL may go on another trip: a BOL is on one trip at most, counting only the stops still to
-- deliver or delivered.
ALTER TABLE trip_stops
  ADD COLUMN not_delivered_id integer REFERENCES delivery_history (id),
  DROP CONSTRAINT trip_stops_despatch_no_key,
  ADD CONSTRAINT trip_stops_trip_despatch_key UNIQUE (trip_no, despatch_no);
CREATE UNIQUE INDEX trip_stops_one_open_trip ON trip_stops (despatch_no)
  WHERE not_delivered_id IS NULL;
CREATE INDEX trip_stops_despatch_idx ON trip_stops (despatch_no);

-- A receipt moved from the BOL's proof of delivery to its history is still in use.
CREATE OR REPLACE FUNCTION queue_file_purge() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.storage_key IS NOT NULL
     AND (TG_OP = 'DELETE' OR NEW.storage_key IS DISTINCT FROM OLD.storage_key)
     AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.storage_key = OLD.storage_key)
     AND NOT EXISTS (SELECT 1 FROM despatch_proofs p WHERE p.storage_key = OLD.storage_key)
     AND NOT EXISTS (SELECT 1 FROM delivery_history h WHERE h.storage_key = OLD.storage_key) THEN
    INSERT INTO file_purges (storage_key) VALUES (OLD.storage_key)
    ON CONFLICT (storage_key) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER delivery_history_queue_file_purge
  AFTER DELETE OR UPDATE OF storage_key ON delivery_history
  FOR EACH ROW EXECUTE FUNCTION queue_file_purge();

-- Whoever watches the BOL, or an order on it, is told it came back, as of any other outcome
-- (stop_delivery_changes_noted, order_delivery_changes_noted).
CREATE FUNCTION not_delivered_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('despatch', NEW.despatch_no::text, 'not_delivered');
  PERFORM note_order_change(o.order_no, 'not_delivered', 'despatch', NEW.despatch_no::text)
  FROM (SELECT DISTINCT l.order_no FROM despatch_lines dl
        JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
        WHERE dl.despatch_no = NEW.despatch_no) o;
  RETURN NULL;
END $$;
CREATE TRIGGER not_delivered_noted AFTER INSERT ON delivery_history
  FOR EACH ROW WHEN (NEW.outcome = 'not_delivered' AND NEW.replaced_at IS NULL)
  EXECUTE FUNCTION not_delivered_noted();

SELECT track_live_changes();
