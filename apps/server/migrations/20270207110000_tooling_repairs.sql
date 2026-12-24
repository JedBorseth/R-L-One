-- Dies and plates that need repair (Trello card 105): staff flag a die or plate set as needing
-- repair with what is wrong, and clear the flag once it is fixed. Every flag stays as the tool's
-- repair history: who flagged it and when, and who marked it repaired, when and how (by hand,
-- on a tooling PO line that came back, or by retiring the tool).
--
-- An open flag on a tool that an open order line or job's item uses is raised on the order,
-- the job, Tooling to order and the dashboard, so the repair is done before the job runs.

CREATE TABLE tooling_repairs (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tooling_id     integer NOT NULL REFERENCES tooling (id) ON DELETE CASCADE,
  -- What is wrong, as staff wrote it.
  note           text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  flagged_at     timestamptz NOT NULL DEFAULT now(),
  flagged_by     text REFERENCES auth_user (id),
  -- Null while it still needs repair.
  repaired_at    timestamptz,
  repaired_by    text REFERENCES auth_user (id),
  repaired_note  text NOT NULL DEFAULT '' CHECK (length(repaired_note) <= 500),
  -- The tooling PO line whose receipt fixed it (a repair, or a replacement).
  po_line_id     integer REFERENCES purchase_order_lines (id) ON DELETE SET NULL
);

-- One open flag per tool.
CREATE UNIQUE INDEX tooling_repairs_open_idx ON tooling_repairs (tooling_id)
  WHERE repaired_at IS NULL;
CREATE INDEX tooling_repairs_tooling_idx ON tooling_repairs (tooling_id, flagged_at DESC);

-- A tooling PO line that sends a die or plate set out for repair, rather than buying a new
-- one, a replacement or a spare. It always names the tool (`tooling_id`).
ALTER TABLE purchase_order_lines
  ADD COLUMN tooling_repair boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT purchase_order_lines_tooling_repair_tool
    CHECK (NOT tooling_repair OR tooling_id IS NOT NULL);

SELECT track_live_changes();
