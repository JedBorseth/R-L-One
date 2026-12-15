-- Styles, flutes and spec costing (OrderlineBOX PCKm003, PCKm014, PCKt001 costing).
--
-- Flutes gain their board flutes, take-up and partition end cell difference. Styles gain the
-- OrderlineBOX flags, a three-way dimensions mode, their components (up to five) and the
-- FEFCO blank layout the quoting engine draws them with (docs/orderline-departures.md,
-- "Styles follow FEFCO"). Style route rows gain a cost centre and the conditions that decide
-- whether a new spec copies them. A spec version can carry the quote-engine inputs it was
-- costed with, so a spec made without a quote is costed the way a quote is.

ALTER TABLE flutes
  ADD COLUMN board_flutes          text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(board_flutes) <= 3),
  ADD COLUMN take_up               numeric(6, 3) NOT NULL DEFAULT 0 CHECK (take_up >= 0),
  ADD COLUMN cell_diff_from_16ths  integer NOT NULL DEFAULT 0 CHECK (cell_diff_from_16ths >= 0),
  ADD COLUMN cell_diff_to_16ths    integer NOT NULL DEFAULT 0 CHECK (cell_diff_to_16ths >= 0);

ALTER TABLE styles
  ADD COLUMN dims_mode            text NOT NULL DEFAULT 'calculated'
    CHECK (dims_mode IN ('calculated', 'manual', 'manual_scores')),
  ADD COLUMN blank_layout         text
    CHECK (blank_layout IN ('rsc', 'hsc', 'fol', 'sleeve', 'tray', 'wrap', 'pad', 'die_cut')),
  ADD COLUMN flat_pct             numeric(6, 2) NOT NULL DEFAULT 0 CHECK (flat_pct >= 0),
  ADD COLUMN print_scores         boolean NOT NULL DEFAULT false,
  ADD COLUMN multi_depth          boolean NOT NULL DEFAULT false,
  ADD COLUMN divisions            boolean NOT NULL DEFAULT false,
  ADD COLUMN buffers              boolean NOT NULL DEFAULT false,
  ADD COLUMN pads                 boolean NOT NULL DEFAULT false,
  ADD COLUMN slits                boolean NOT NULL DEFAULT false,
  ADD COLUMN reverse_slits        boolean NOT NULL DEFAULT false,
  ADD COLUMN stack_factor_pct     numeric(6, 2) NOT NULL DEFAULT 0 CHECK (stack_factor_pct >= 0);

UPDATE styles SET dims_mode = 'manual' WHERE manual_dimensions;

-- The FEFCO slotted styles RL makes, by their number (OrderlineBOX numbers them 200, 201,
-- 203 or 0200, 0201, 0203).
UPDATE styles SET blank_layout = CASE
    WHEN style_no IN ('200', '0200') THEN 'hsc'
    WHEN style_no IN ('201', '0201') THEN 'rsc'
    WHEN style_no IN ('203', '0203') THEN 'fol'
  END
WHERE style_no IN ('200', '0200', '201', '0201', '203', '0203');

-- A style's components: the pieces one box is made of (OrderlineBOX PCKm003a). A style
-- without rows is one piece. A two-piece box is one component of quantity 2.
CREATE TABLE style_components (
  style_id      integer NOT NULL REFERENCES styles (id) ON DELETE CASCADE,
  component_no  integer NOT NULL CHECK (component_no BETWEEN 1 AND 5),
  description   text NOT NULL DEFAULT '',
  quantity      integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY (style_id, component_no)
);

-- Two-piece boxes were recognised from their words until styles had components.
INSERT INTO style_components (style_id, component_no, description, quantity)
SELECT id, 1, 'Half box', 2 FROM styles
WHERE style_no = '2201' OR description ~* '\m(two|2)[- ]?(piece|pce|pc)s?\M';

ALTER TABLE style_route_ops
  ADD COLUMN cost_centre_code  text,
  ADD COLUMN cost_centre_k     text GENERATED ALWAYS AS ('cost_centre') STORED,
  -- Route-row conditions (OrderlineBOX PCKm003da): a new spec copies the row only when its
  -- design meets every one. 'any' (or null) always meets it.
  ADD COLUMN join_condition    text NOT NULL DEFAULT 'any'
    CHECK (join_condition IN ('any', 'glued', 'stitched', 'joined', 'unjoined')),
  -- null = any print; 0 = plain; 1-5 = that many colours.
  ADD COLUMN print_colours     integer CHECK (print_colours BETWEEN 0 AND 5),
  ADD COLUMN hand_holes        boolean NOT NULL DEFAULT false,
  -- null = every component; else the component (1-5) this step makes.
  ADD COLUMN component_no      integer CHECK (component_no BETWEEN 1 AND 5),
  ADD COLUMN stock_board       text NOT NULL DEFAULT 'any'
    CHECK (stock_board IN ('any', 'yes', 'no')),
  ADD COLUMN die_cut           text NOT NULL DEFAULT 'any' CHECK (die_cut IN ('any', 'yes', 'no')),
  ADD COLUMN case_maker        text NOT NULL DEFAULT 'any'
    CHECK (case_maker IN ('any', 'yes', 'no')),
  ADD FOREIGN KEY (cost_centre_k, cost_centre_code) REFERENCES reference_codes (kind, code);

-- The quote-engine inputs a spec version was costed with (one row per version that has been
-- costed), so the spec screen reopens them and a new version or copy carries them.
CREATE TABLE spec_costings (
  spec_version_id  integer PRIMARY KEY REFERENCES spec_versions (id) ON DELETE CASCADE,
  quote_type       text NOT NULL,
  inputs           jsonb NOT NULL,
  costed_at        timestamptz NOT NULL DEFAULT now(),
  costed_by        text REFERENCES auth_user (id)
);
