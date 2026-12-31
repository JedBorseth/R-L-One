-- A signed BOL kept on paper: who ticked "Signed copy on file" on the BOL, and when. Existing
-- BOLs stay as they are: missing until somebody says so or uploads the scan.
ALTER TABLE despatch_notes
  ADD COLUMN proof_on_file_at timestamptz,
  ADD COLUMN proof_on_file_by text REFERENCES auth_user (id),
  ADD CONSTRAINT despatch_notes_proof_on_file_check
    CHECK (proof_on_file_by IS NULL OR proof_on_file_at IS NOT NULL);

-- Nobody receives a load that was refused: it may be recorded without a name.
ALTER TABLE stop_deliveries
  DROP CONSTRAINT stop_deliveries_receiver_name_check,
  ADD CONSTRAINT stop_deliveries_receiver_name_check
    CHECK (length(receiver_name) <= 100 AND (receiver_name <> '' OR outcome = 'refused'));
