-- Samples: who to tell when one is made, and sending it (docs/departures.md, "Samples are made
-- on a job of their own").
--
-- Nothing changes for samples already on file: none is marked as sent, and nobody is told of
-- one asked for before this, since only its "requested by" text says who asked.
ALTER TABLE spec_samples
  -- The member of staff who asked: the one `requested_by` names, else who logged the request.
  ADD COLUMN requester_id text REFERENCES auth_user (id) ON DELETE SET NULL,
  -- When it went to the customer; null until it has.
  ADD COLUMN sent_on date,
  -- A courier, our truck, a rep taking it.
  ADD COLUMN sent_via text NOT NULL DEFAULT '',
  -- The courier's tracking number.
  ADD COLUMN sent_reference text NOT NULL DEFAULT '',
  -- The name and address on the packing slip, a line each.
  ADD COLUMN sent_to text NOT NULL DEFAULT '';

-- A sample made, noted for whoever watches its item and for its requester: `ChangeNotices.send`
-- finds the requester from the job. As in `note_order_change`, only what a signed-in member of
-- staff does counts, and the importer and the seed (`rlone.history_brief`) tell nobody.
CREATE FUNCTION sample_made_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF nullif(current_setting('rlone.user_id', true), '') IS NOT NULL
     AND coalesce(current_setting('rlone.history_brief', true), '') <> 'on' THEN
    PERFORM set_config(
      'rlone.record_changes',
      coalesce(current_setting('rlone.record_changes', true), '')
        || (SELECT jsonb_build_array('spec', s.item_no, 'sample_made', 'job', NEW.wo_no::text)::text
            FROM spec_samples sa JOIN specs s ON s.id = sa.spec_id
            WHERE sa.id = NEW.spec_sample_id)
        || E'\n',
      true);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sample_made_noted AFTER UPDATE OF status ON works_orders
  FOR EACH ROW WHEN (NEW.spec_sample_id IS NOT NULL AND NEW.status = 'complete'
                     AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION sample_made_noted();
