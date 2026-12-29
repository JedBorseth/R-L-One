-- Tooling POs carry the approved CAD from ordering to the die record, and the tool is checked
-- against it at receiving (Trello card 114; docs/departures.md "CAD revisions follow the tool").

-- A file can be a die's CAD or a plate set's artwork, with its revision, and approved (who and
-- when). The latest approved one of a record is current; older ones are kept and marked old.
-- On a tooling PO a drawing can name the line it is for. A file copied to another record (an
-- item's CAD put on the PO, the PO's files put on the die it bought) names the file it was
-- copied from and shares its stored content: an object never changes once written.
ALTER TABLE attachments
  ADD COLUMN drawing        text CHECK (drawing IN ('cad', 'artwork')),
  ADD COLUMN revision       text NOT NULL DEFAULT ''
    CHECK (revision = btrim(revision) AND length(revision) <= 20),
  ADD COLUMN approved_at    timestamptz,
  ADD COLUMN approved_by    text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN po_line_id     integer REFERENCES purchase_order_lines (id) ON DELETE SET NULL,
  ADD COLUMN copied_from_id integer REFERENCES attachments (id) ON DELETE SET NULL,
  ADD CONSTRAINT attachments_approved_drawing CHECK (approved_at IS NULL OR drawing IS NOT NULL),
  ADD CONSTRAINT attachments_po_line_on_po CHECK (po_line_id IS NULL OR po_no IS NOT NULL),
  DROP CONSTRAINT attachments_storage_key_key;

CREATE INDEX attachments_storage_key_idx ON attachments (storage_key)
  WHERE storage_key IS NOT NULL;
CREATE INDEX attachments_copied_from_idx ON attachments (copied_from_id)
  WHERE copied_from_id IS NOT NULL;
CREATE INDEX attachments_po_line_idx ON attachments (po_line_id) WHERE po_line_id IS NOT NULL;

-- Copies share a stored file: it is queued for deleting only once no row names it.
CREATE OR REPLACE FUNCTION queue_file_purge() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.storage_key IS NOT NULL
     AND (TG_OP = 'DELETE' OR NEW.storage_key IS DISTINCT FROM OLD.storage_key)
     AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.storage_key = OLD.storage_key)
     AND NOT EXISTS (SELECT 1 FROM despatch_proofs p WHERE p.storage_key = OLD.storage_key) THEN
    INSERT INTO file_purges (storage_key) VALUES (OLD.storage_key)
    ON CONFLICT (storage_key) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

-- What a tooling PO line tells the maker: dies their number up, die size, press sheet and board;
-- plates their print size (in width16ths / length16ths). Sizes in sixteenths of an inch, 0 when
-- not given. Filled in from the item when the line is raised, and printed on the PO. What the
-- receiver found when it arrived: whether it matches the CAD or artwork, and a note.
ALTER TABLE purchase_order_lines
  ADD COLUMN tooling_number_up     integer NOT NULL DEFAULT 0 CHECK (tooling_number_up >= 0),
  ADD COLUMN tooling_width_16ths   integer NOT NULL DEFAULT 0 CHECK (tooling_width_16ths >= 0),
  ADD COLUMN tooling_length_16ths  integer NOT NULL DEFAULT 0 CHECK (tooling_length_16ths >= 0),
  ADD COLUMN tooling_sheet_width_16ths  integer NOT NULL DEFAULT 0
    CHECK (tooling_sheet_width_16ths >= 0),
  ADD COLUMN tooling_sheet_length_16ths integer NOT NULL DEFAULT 0
    CHECK (tooling_sheet_length_16ths >= 0),
  ADD COLUMN tooling_board         text NOT NULL DEFAULT '' CHECK (length(tooling_board) <= 60),
  ADD COLUMN tooling_matches       boolean,
  ADD COLUMN tooling_check_note    text NOT NULL DEFAULT ''
    CHECK (length(tooling_check_note) <= 500),
  ADD COLUMN tooling_checked_by    text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN tooling_checked_at    timestamptz;

-- Which files went with each send of a PO, with their revisions: [{fileName, drawing,
-- revision, lineNo}].
ALTER TABLE purchase_order_sends
  ADD COLUMN files jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Files on tooling POs already received were shown on the die or plate from the PO. They are
-- now the tool's own: copy each onto the tool its line received.
INSERT INTO attachments (tooling_id, file_name, content_type, size_bytes, content, storage_key,
                         note, uploaded_by, uploaded_at, copied_from_id)
SELECT DISTINCT ON (l.tooling_id, a.id)
       l.tooling_id, a.file_name, a.content_type, a.size_bytes, a.content, a.storage_key,
       a.note, a.uploaded_by, a.uploaded_at, a.id
FROM purchase_order_lines l
JOIN attachments a ON a.po_no = l.po_no
WHERE l.tooling_kind IS NOT NULL AND l.tooling_id IS NOT NULL AND l.received_qty > 0
ORDER BY l.tooling_id, a.id;
