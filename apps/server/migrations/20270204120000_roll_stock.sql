-- Roll stock (Trello card 72): Masonite and chipboard rolls bought by the ton, a full truck at a
-- time, and sheeted off for jobs (docs/roll-stock.md).
--
-- roll_grades: each grade of roll RL buys, with the basis weight (lb per 1,000 sq ft) that turns
-- a roll's weight into square feet and linear feet, its caliper, whether it has a grain
-- direction, and the supplier it comes from. Roll parts of the grade (parts.kind = 'roll', by
-- parts.roll_grade) take its basis weight. Staff enter the real grades: none are seeded.
CREATE TABLE roll_grades (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code           text NOT NULL CHECK (code <> ''),
  description    text NOT NULL DEFAULT '',
  -- Pounds per 1,000 sq ft (MSF).
  lb_per_msf     numeric(8, 2) NOT NULL CHECK (lb_per_msf > 0),
  -- Thickness in points (thousandths of an inch); null when not known.
  caliper_pt     numeric(8, 2) CHECK (caliper_pt > 0),
  -- Sheets must run with the grain: the sheet's width goes across the roll, never turned.
  directional    boolean NOT NULL DEFAULT false,
  supplier_code  text REFERENCES suppliers (code),
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX roll_grades_code_key ON roll_grades (lower(code));

-- The widths of a grade RL stocks: the least it keeps on hand, in rolls, and what a full roll
-- of the width usually weighs (pounds), which turns rolls into pounds when ordering a truck.
CREATE TABLE roll_grade_widths (
  grade_id   integer NOT NULL REFERENCES roll_grades (id) ON DELETE CASCADE,
  width_in   numeric(8, 3) NOT NULL CHECK (width_in > 0),
  min_rolls  integer NOT NULL DEFAULT 0 CHECK (min_rolls >= 0),
  roll_lbs   numeric(10, 1) NOT NULL CHECK (roll_lbs > 0),
  PRIMARY KEY (grade_id, width_in)
);

-- How each roll supplier is ordered from: at least `min_rolls` a truck (a full truck), at most
-- `max_rolls` and `max_lbs` when the truck is limited by count or by weight.
CREATE TABLE roll_supplier_rules (
  supplier_code  text PRIMARY KEY REFERENCES suppliers (code),
  min_rolls      integer NOT NULL DEFAULT 22 CHECK (min_rolls > 0),
  max_rolls      integer CHECK (max_rolls > 0),
  max_lbs        numeric(10, 0) CHECK (max_lbs > 0),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (max_rolls IS NULL OR max_rolls >= min_rolls)
);

SELECT track_live_changes();
