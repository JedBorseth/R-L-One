-- Chipboard rolls, bought by the ton and stocked by weight (docs/quoting.md, "Chipboard
-- rolls"). A roll part holds its stock in pounds (unit LB); its width and basis weight turn
-- that weight into MSF (for costing) and linear feet (for the floor). Purchase order lines
-- for rolls are priced per ton of 2,000 lb.

INSERT INTO reference_codes (kind, code, description, attributes, sort_order) VALUES
  ('unit', 'LB', 'Pound', '{"unitType":"measure","perValue":1}', 8)
ON CONFLICT (kind, code) DO NOTHING;

ALTER TABLE parts DROP CONSTRAINT parts_kind_check;
ALTER TABLE parts ADD CONSTRAINT parts_kind_check
  CHECK (kind IN ('finished', 'board', 'other', 'roll'));

ALTER TABLE parts
  ADD COLUMN roll_grade     text,
  ADD COLUMN roll_width_in  numeric(8, 3) CHECK (roll_width_in > 0),
  ADD COLUMN lb_per_msf     numeric(8, 2) CHECK (lb_per_msf > 0),
  ADD CONSTRAINT parts_roll_check CHECK (
    (kind = 'roll') = (roll_width_in IS NOT NULL AND lb_per_msf IS NOT NULL)
  );

ALTER TABLE purchase_order_lines DROP CONSTRAINT purchase_order_lines_price_basis_check;
ALTER TABLE purchase_order_lines ADD CONSTRAINT purchase_order_lines_price_basis_check
  CHECK (price_basis IN ('per_unit', 'per_msf', 'per_ton'));
