-- A stop keeps where it was sent, the place on the map with the address, so a later change to the
-- customer's address neither sends a truck that is out somewhere else nor re-times a trip that is
-- done. `sent_address` is null while the stop goes by its BOL; `sent_location` is null when the
-- place was not on the map.
ALTER TABLE trip_stops
  ADD COLUMN sent_address jsonb CHECK (jsonb_typeof(sent_address) = 'object'),
  ADD COLUMN sent_location jsonb CHECK (jsonb_typeof(sent_location) = 'object');
-- The place that goes with `kept_address`.
ALTER TABLE despatch_notes ADD COLUMN kept_location jsonb
  CHECK (jsonb_typeof(kept_location) = 'object');
UPDATE change_history_tables SET skipped_columns = skipped_columns || '{kept_location}'::text[]
WHERE table_name = 'despatch_notes';
UPDATE change_history_tables
SET skipped_columns = skipped_columns || '{sent_address,sent_location}'::text[]
WHERE table_name = 'trip_stops';

-- Loads whose address changed before now: where it went is known, its place no longer is.
UPDATE trip_stops ts SET sent_address = n.kept_address
FROM despatch_notes n, trips t
WHERE n.despatch_no = ts.despatch_no AND t.trip_no = ts.trip_no AND n.kept_address IS NOT NULL
  AND (t.status <> 'planned' OR ts.not_delivered_id IS NOT NULL);

-- As before, and a load the supplier delivered has gone once any of it is booked as arrived, whatever
-- its ship date: a receipt counts for the order line's BOLs in turn (`direct_arrivals`).
CREATE OR REPLACE FUNCTION bol_has_gone(n despatch_notes) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = n.despatch_no)
      OR EXISTS (SELECT 1 FROM despatch_proofs p WHERE p.despatch_no = n.despatch_no)
      OR n.proof_on_file_at IS NOT NULL
      OR (supplier_delivers(n.despatch_no)
          AND EXISTS (SELECT 1 FROM direct_arrivals(n.despatch_no) da WHERE da.arrived > 0))
      OR coalesce(
           (SELECT t.status <> 'planned' FROM trip_stops ts JOIN trips t ON t.trip_no = ts.trip_no
            WHERE ts.despatch_no = n.despatch_no AND ts.not_delivered_id IS NULL LIMIT 1),
           n.off_trip_no IS NULL AND n.despatch_date < current_date
             AND NOT EXISTS (SELECT 1 FROM delivery_history h
                             WHERE h.despatch_no = n.despatch_no AND h.replaced_at IS NULL))
$$;

CREATE OR REPLACE FUNCTION keep_bol_address() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  account text;
  address integer;
  was jsonb := jsonb_build_object(
    'name', OLD.name, 'lines', OLD.address_lines, 'city', OLD.city, 'region', OLD.region,
    'postcode', OLD.postcode, 'country', OLD.country, 'phone', OLD.phone);
  place jsonb := CASE WHEN OLD.latitude IS NOT NULL THEN
    jsonb_build_object('lat', OLD.latitude::float8, 'lng', OLD.longitude::float8) END;
  moved boolean :=
    (OLD.name, OLD.address_lines, OLD.city, OLD.region, OLD.postcode, OLD.country)
    IS DISTINCT FROM
    (NEW.name, NEW.address_lines, NEW.city, NEW.region, NEW.postcode, NEW.country);
BEGIN
  IF TG_TABLE_NAME = 'customers' THEN
    account := NEW.code;
  ELSE
    account := NEW.customer_code;
    address := OLD.id;
    was := was || jsonb_build_object('contactName', OLD.contact_name);
  END IF;
  -- Stops of trips that left. Only the place changed: an address that had none and is put on the
  -- map still helps a truck on its way there, so that one waits until the stop is over.
  UPDATE trip_stops ts
  SET sent_address = coalesce(n.kept_address, was),
      sent_location = CASE WHEN n.kept_address IS NULL THEN place ELSE n.kept_location END
  FROM despatch_notes n, trips t
  WHERE n.despatch_no = ts.despatch_no AND t.trip_no = ts.trip_no
    AND n.customer_code = account AND n.delivery_address_id IS NOT DISTINCT FROM address
    AND ts.sent_address IS NULL
    AND (t.status <> 'planned' OR ts.not_delivered_id IS NOT NULL)
    AND (moved OR place IS NOT NULL OR t.status = 'done' OR ts.not_delivered_id IS NOT NULL
         OR EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = ts.despatch_no));
  IF moved THEN
    UPDATE despatch_notes n SET kept_address = was, kept_location = place
    WHERE n.customer_code = account AND n.delivery_address_id IS NOT DISTINCT FROM address
      AND n.kept_address IS NULL AND n.status = 'confirmed' AND bol_has_gone(n);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER keep_bol_address ON delivery_addresses;
CREATE TRIGGER keep_bol_address AFTER UPDATE ON delivery_addresses FOR EACH ROW
  WHEN ((OLD.name, OLD.address_lines, OLD.city, OLD.region, OLD.postcode, OLD.country,
         OLD.latitude, OLD.longitude)
        IS DISTINCT FROM
        (NEW.name, NEW.address_lines, NEW.city, NEW.region, NEW.postcode, NEW.country,
         NEW.latitude, NEW.longitude))
  EXECUTE FUNCTION keep_bol_address();
DROP TRIGGER keep_bol_address ON customers;
CREATE TRIGGER keep_bol_address AFTER UPDATE ON customers FOR EACH ROW
  WHEN ((OLD.name, OLD.address_lines, OLD.city, OLD.region, OLD.postcode, OLD.country,
         OLD.latitude, OLD.longitude)
        IS DISTINCT FROM
        (NEW.name, NEW.address_lines, NEW.city, NEW.region, NEW.postcode, NEW.country,
         NEW.latitude, NEW.longitude))
  EXECUTE FUNCTION keep_bol_address();
