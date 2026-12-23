-- Die types become a setup table (Setup > Die types; Trello card 88), and dies and plates keep
-- files: CAD drawings, PDFs and photos (Trello card 85).
--
-- A die's type was one of three fixed values (flatbed, rotary, jumbo). Managers now keep the
-- list: add, rename, reorder and retire types. A type keeps its short code for good, so the
-- dies and tooling PO lines that name it never change; only its name does. The old rotary is
-- renamed 66" Rotary, Pioneer is added, and Jumbo is retired: dies already typed Jumbo keep it
-- and still show it, but it can't be picked for a die again.
CREATE TABLE die_types (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{1,30}$'),
  name        text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 40),
  sort_order  integer NOT NULL DEFAULT 0,
  retired_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX die_types_name_idx ON die_types (upper(name));

INSERT INTO die_types (code, name, sort_order, retired_at) VALUES
  ('flatbed', 'Flatbed', 1, NULL),
  ('rotary', '66" Rotary', 2, NULL),
  ('pioneer', 'Pioneer', 3, NULL),
  ('jumbo', 'Jumbo', 4, now());

ALTER TABLE tooling
  DROP CONSTRAINT tooling_die_type_check,
  ADD CONSTRAINT tooling_die_type_fkey FOREIGN KEY (die_type) REFERENCES die_types (code);

ALTER TABLE purchase_order_lines
  DROP CONSTRAINT purchase_order_lines_tooling_die_type_check,
  ADD CONSTRAINT purchase_order_lines_tooling_die_type_fkey
    FOREIGN KEY (tooling_die_type) REFERENCES die_types (code);

-- Files on a die or plate (docs/attachments.md). A tool is named by its row, not its number:
-- a retired tool frees its number for a new one, and each keeps its own files.
ALTER TABLE attachments
  ADD COLUMN tooling_id integer REFERENCES tooling (id) ON DELETE CASCADE,
  DROP CONSTRAINT attachments_check,
  ADD CONSTRAINT attachments_one_record CHECK (
    num_nonnulls(customer_code, quote_id, spec_id, order_no, wo_no, po_no, supplier_code,
                 despatch_no, tooling_id) = 1
  );

CREATE INDEX attachments_tooling_idx ON attachments (tooling_id) WHERE tooling_id IS NOT NULL;

-- Put the new table in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
