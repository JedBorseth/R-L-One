-- Notes for next time (Trello card 102): what an operator wants remembered the next time an
-- item runs, on one machine of its route or on the whole item. The shop floor writes them on
-- the job screen; who wrote one, or the office, puts it right or removes it. Changes to the
-- box itself (a size, a score) are the office's to make on the item, not a note.

CREATE TABLE item_run_notes (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id        integer NOT NULL REFERENCES specs (id) ON DELETE CASCADE,
  -- The machine it is for; NULL for every machine.
  machine_code   text REFERENCES machines (code),
  note           text NOT NULL CHECK (note = btrim(note) AND note <> '' AND length(note) <= 1000),
  -- The job it was written on.
  wo_no          integer REFERENCES works_orders (wo_no) ON DELETE SET NULL,
  operator_code  text,
  operator_k     text GENERATED ALWAYS AS ('operator') STORED,
  written_by     text REFERENCES auth_user (id),
  written_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text REFERENCES auth_user (id),
  updated_at     timestamptz,
  FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX item_run_notes_spec_idx ON item_run_notes (spec_id, written_at DESC);

SELECT track_live_changes();
