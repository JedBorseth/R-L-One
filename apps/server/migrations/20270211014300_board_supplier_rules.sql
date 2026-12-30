-- Who board of a grade is bought from first (Setup > Board grades > Preferred suppliers): for
-- every sheet, or for sheets of a size range (null = no limit that way). Board to order, board
-- decisions and stock sheets propose this supplier; the buyer can still change it. Starts
-- empty, so nothing is proposed differently until staff add a rule.
CREATE TABLE board_supplier_rules (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  material_id       integer NOT NULL REFERENCES materials (id) ON DELETE CASCADE,
  supplier_code     text NOT NULL REFERENCES suppliers (code) ON UPDATE CASCADE ON DELETE CASCADE,
  min_width_16ths   integer CHECK (min_width_16ths > 0),
  max_width_16ths   integer CHECK (max_width_16ths > 0),
  min_length_16ths  integer CHECK (min_length_16ths > 0),
  max_length_16ths  integer CHECK (max_length_16ths > 0),
  notes             text NOT NULL DEFAULT '',
  updated_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (min_width_16ths <= max_width_16ths),
  CHECK (min_length_16ths <= max_length_16ths)
);
CREATE INDEX board_supplier_rules_material ON board_supplier_rules (material_id);
CREATE INDEX board_supplier_rules_supplier ON board_supplier_rules (supplier_code);

SELECT track_live_changes();
