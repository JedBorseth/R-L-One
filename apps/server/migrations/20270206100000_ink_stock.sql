-- Ink stock (Trello card "Ink: stock tracking and ordering", docs/ink.md). Each ink colour is a
-- stocked part (parts.kind = 'other') with an ink_parts row saying it is ink: stock ink, kept
-- above a minimum, or customer ink, bought for one customer's items as their jobs need it. Print
-- plates' colours link to ink parts, so a job knows the inks its item prints with. Ink is bought
-- on sundry POs at the supplier's price on file (supplier_part_prices), received to stock in
-- goods in, and booked against jobs as a material issue (so it shows in the job's cost).

-- Ink is weighed: pounds (LB) by default, or kilograms; litres for ink bought by volume.
INSERT INTO reference_codes (kind, code, description, attributes, sort_order) VALUES
  ('unit', 'KG', 'Kilogram', '{"unitType":"weight","perValue":1}', 9),
  ('unit', 'LTR', 'Litre', '{"unitType":"volume","perValue":1}', 10)
ON CONFLICT (kind, code) DO NOTHING;

-- An ink part. `job_qty` is what one job usually takes of it (0 = not known: any ink on hand
-- will do); `order_qty` the least to buy at once (a pail or drum; 0 = no least).
CREATE TABLE ink_parts (
  part_id        integer PRIMARY KEY REFERENCES parts (id) ON DELETE CASCADE,
  ink_type       text NOT NULL CHECK (ink_type IN ('stock', 'customer')),
  colour         text NOT NULL CHECK (colour <> '' AND colour = btrim(colour)),
  customer_code  text REFERENCES customers (code),
  supplier_code  text REFERENCES suppliers (code),
  job_qty        numeric(12, 3) NOT NULL DEFAULT 0 CHECK (job_qty >= 0),
  order_qty      numeric(12, 3) NOT NULL DEFAULT 0 CHECK (order_qty >= 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (ink_type = 'customer' OR customer_code IS NULL)
);
CREATE INDEX ink_parts_customer_idx ON ink_parts (customer_code) WHERE customer_code IS NOT NULL;

-- Which ink each colour of a plate set prints with. `colour` is the colour as the plate lists
-- it (tooling.colours); a link whose colour is no longer on the plate is ignored and dropped the
-- next time the plate's inks are saved.
CREATE TABLE plate_inks (
  tooling_id  integer NOT NULL REFERENCES tooling (id) ON DELETE CASCADE,
  colour      text NOT NULL CHECK (colour <> ''),
  part_id     integer NOT NULL REFERENCES ink_parts (part_id) ON DELETE CASCADE,
  PRIMARY KEY (tooling_id, colour)
);
CREATE INDEX plate_inks_part_idx ON plate_inks (part_id);

-- The stock inks RL always keeps. No minimum, price or supplier: staff set those on Stock, Ink.
WITH added AS (
  INSERT INTO parts (part_no, kind, description, unit_code)
  VALUES
    ('INK GCMI 90', 'other', 'GCMI 90 Black', 'LB'),
    ('INK GCMI 74', 'other', 'GCMI 74 Red', 'LB'),
    ('INK GCMI 25', 'other', 'GCMI 25 Green', 'LB'),
    ('INK REFLEX BLUE', 'other', 'Reflex Blue', 'LB'),
    ('INK GREY', 'other', 'Grey', 'LB')
  ON CONFLICT (part_no) DO NOTHING
  RETURNING id, description
)
INSERT INTO ink_parts (part_id, ink_type, colour)
SELECT id, 'stock', description FROM added;

SELECT track_live_changes();
