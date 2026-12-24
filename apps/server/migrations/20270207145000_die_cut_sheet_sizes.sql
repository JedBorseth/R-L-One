-- Die-cut sheet sizes (Trello card 101; docs/sheet-sizes.md). Four sizes, named the same
-- everywhere: the blank (one flat piece), the die size (the die's overall cut size, all pieces
-- included, typed in and never worked out from the blank), the press sheet (die size plus trim:
-- what the machine runs, kept in sheet_deckle_16ths / sheet_chop_16ths as before) and the order
-- sheet (what is bought: one or more press sheets, across and along, plus an optional extra
-- trim for cutting down).
--
-- An existing item keeps its sheet as both its press sheet and its order sheet: one press
-- sheet per order sheet, no extra trim. Nothing is recalculated.

ALTER TABLE spec_versions
  -- How the item is die cut, which sets its starting trim: a full die cut trims both ways, a
  -- partial one trims none, one or both sides, and a box with die-cut features (hand holes,
  -- vents) runs on its blank with no trim. Null for an item that is not die cut, and for a
  -- die-cut item saved before RL One kept this (treated as a full die cut).
  ADD COLUMN die_cut_type text CHECK (die_cut_type IN ('full', 'partial', 'features')),
  -- The die's overall cut size, sixteenths: its width (across, the way the blank's width runs)
  -- and length. 0 when not recorded.
  ADD COLUMN die_width_16ths integer NOT NULL DEFAULT 0 CHECK (die_width_16ths >= 0),
  ADD COLUMN die_length_16ths integer NOT NULL DEFAULT 0 CHECK (die_length_16ths >= 0),
  -- Press sheets on one order sheet, across its width and along its length. Width and length
  -- never swap: the flutes run the same way on both sheets.
  ADD COLUMN order_across integer NOT NULL DEFAULT 1 CHECK (order_across BETWEEN 1 AND 20),
  ADD COLUMN order_along integer NOT NULL DEFAULT 1 CHECK (order_along BETWEEN 1 AND 20),
  -- Extra trim on the order sheet for cutting it down to press sheets, sixteenths.
  ADD COLUMN order_trim_width_16ths integer NOT NULL DEFAULT 0
    CHECK (order_trim_width_16ths >= 0),
  ADD COLUMN order_trim_length_16ths integer NOT NULL DEFAULT 0
    CHECK (order_trim_length_16ths >= 0);

-- The smallest and largest sheet each board supplier makes (Setup > Supplier sheet limits).
-- Staff add, change and remove rows themselves; it starts empty. A change applies to sheets
-- checked from then on: purchase orders already sent keep the sheet they were sent with.
CREATE TABLE supplier_sheet_limits (
  supplier_code     text PRIMARY KEY REFERENCES suppliers (code) ON DELETE CASCADE,
  min_width_16ths   integer NOT NULL DEFAULT 0 CHECK (min_width_16ths >= 0),
  min_length_16ths  integer NOT NULL DEFAULT 0 CHECK (min_length_16ths >= 0),
  max_width_16ths   integer NOT NULL CHECK (max_width_16ths > 0),
  max_length_16ths  integer NOT NULL CHECK (max_length_16ths > 0),
  updated_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (min_width_16ths <= max_width_16ths AND min_length_16ths <= max_length_16ths)
);

-- One row: the order sheet size to aim for when several press sheets go on one (40 x 48, or
-- 48 x 40 the other way round, ships easily), and the trim a full die cut starts with (1" each
-- way, as OrderlineBOX's `dietrim`).
CREATE TABLE sheet_size_settings (
  id                    boolean PRIMARY KEY DEFAULT true CHECK (id),
  target_width_16ths    integer NOT NULL DEFAULT 640 CHECK (target_width_16ths > 0),
  target_length_16ths   integer NOT NULL DEFAULT 768 CHECK (target_length_16ths > 0),
  die_trim_16ths        integer NOT NULL DEFAULT 16 CHECK (die_trim_16ths >= 0),
  updated_by            text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sheet_size_settings DEFAULT VALUES;

SELECT track_live_changes();
