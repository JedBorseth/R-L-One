-- Documents attached to a spec (OrderlineBOX PCKt001g): a reference, where the document is
-- (a link), notes, and whether the job sheet and the acknowledgement remind staff of it. The
-- job sheet lists the ones marked "remind on job sheet". RL One keeps the link, not the file.
CREATE TABLE spec_documents (
  id                       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id                  integer NOT NULL REFERENCES specs (id) ON DELETE CASCADE,
  reference                text NOT NULL CHECK (btrim(reference) <> ''),
  url                      text NOT NULL DEFAULT '',
  notes                    text NOT NULL DEFAULT '',
  remind_on_job_sheet      boolean NOT NULL DEFAULT false,
  remind_on_acknowledgement boolean NOT NULL DEFAULT false,
  created_by               text REFERENCES auth_user (id),
  created_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX spec_documents_spec_idx ON spec_documents (spec_id);

-- Put the new table in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
