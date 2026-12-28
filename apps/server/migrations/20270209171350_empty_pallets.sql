-- Empty pallets (Trello card 110, docs/empty-pallets.md): the physical pallets finished goods
-- are built on. Each stocked pallet size (a `pallet_type` code) is a stocked part
-- (parts.kind = 'other') with an empty_pallet_sizes row, as ink is: so on hand, POs, goods in,
-- on order, the movement ledger and valuation come with it. Booking finished goods onto pallets
-- takes the empty pallets off (`pallet_use` movements); a reversed booking puts them back.
-- Pallets that board arrives on and are kept go in at no cost (`pallet_reuse`).

-- 1. One code per pallet size. The old system's import made each size twice: its code table
-- has "4048" described "40 x 48", and items brought "40 x 48" itself. Codes whose description
-- (spaces and case aside) is the same are one size: every record moves to the code kept, and
-- the others are retired. The code kept is the one that reads as its description, else the one
-- in use, else the first. The old-system import runs this again after it loads codes.
-- `only_codes` limits it to those codes (tests); null looks at every pallet type.
CREATE FUNCTION merge_pallet_type_duplicates(only_codes text[] DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  dup record;
  merged integer := 0;
BEGIN
  FOR dup IN
    WITH keyed AS (
      SELECT c.code, c.active,
             lower(regexp_replace(replace(coalesce(nullif(btrim(c.description), ''), c.code),
                                          '×', 'x'), '\s+', '', 'g')) AS size_key,
             lower(regexp_replace(replace(c.code, '×', 'x'), '\s+', '', 'g')) AS code_key,
             (SELECT count(*) FROM spec_versions v WHERE v.pallet_type_code = c.code)
               + (SELECT count(*) FROM pallets p WHERE p.pallet_type_code = c.code) AS uses
      FROM reference_codes c
      WHERE c.kind = 'pallet_type' AND (only_codes IS NULL OR c.code = ANY (only_codes))
    ),
    ranked AS (
      SELECT code, size_key,
             first_value(code) OVER (
               PARTITION BY size_key
               ORDER BY (code_key = size_key) DESC, active DESC, uses DESC, code
             ) AS keep
      FROM keyed
    )
    SELECT code, keep FROM ranked WHERE code <> keep ORDER BY keep, code
  LOOP
    UPDATE spec_versions SET pallet_type_code = dup.keep WHERE pallet_type_code = dup.code;
    UPDATE pallets SET pallet_type_code = dup.keep WHERE pallet_type_code = dup.code;
    INSERT INTO trip_collection_pallets (trip_no, purchase_order_line_id, pallet_type_code, pallets)
    SELECT trip_no, purchase_order_line_id, dup.keep, pallets
    FROM trip_collection_pallets WHERE pallet_type_code = dup.code
    ON CONFLICT (trip_no, purchase_order_line_id, pallet_type_code) DO UPDATE
      SET pallets = least(trip_collection_pallets.pallets + EXCLUDED.pallets, 60);
    DELETE FROM trip_collection_pallets WHERE pallet_type_code = dup.code;
    -- A stocked duplicate hands its stock row to the code kept, unless that has one already.
    UPDATE empty_pallet_sizes SET pallet_type_code = dup.keep
    WHERE pallet_type_code = dup.code
      AND NOT EXISTS (SELECT 1 FROM empty_pallet_sizes k WHERE k.pallet_type_code = dup.keep);
    -- The code kept takes any attribute (an empty weight) only the duplicate has.
    UPDATE reference_codes k
    SET attributes = d.attributes || k.attributes, active = k.active OR d.active,
        updated_at = now()
    FROM reference_codes d
    WHERE k.kind = 'pallet_type' AND k.code = dup.keep
      AND d.kind = 'pallet_type' AND d.code = dup.code;
    UPDATE reference_codes SET active = false, updated_at = now()
    WHERE kind = 'pallet_type' AND code = dup.code AND active;
    merged := merged + 1;
  END LOOP;
  RETURN merged;
END $$;

-- 2. A stocked pallet size. Its minimum is the part's `min_stock`, its cost the supplier's price
-- on file (`supplier_part_prices`), and `order_qty` the usual quantity bought at once.
CREATE TABLE empty_pallet_sizes (
  part_id           integer PRIMARY KEY REFERENCES parts (id) ON DELETE CASCADE,
  pallet_type_code  text NOT NULL UNIQUE,
  pallet_type_k     text GENERATED ALWAYS AS ('pallet_type') STORED,
  supplier_code     text REFERENCES suppliers (code) ON UPDATE CASCADE,
  order_qty         numeric(12, 0) NOT NULL DEFAULT 0 CHECK (order_qty >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (pallet_type_k, pallet_type_code) REFERENCES reference_codes (kind, code)
);

-- 3. Movement types: empty pallets used under finished goods booked to stock (and put back
-- when the booking is reversed), and pallets reused from deliveries.
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type IN (
  'goods_receipt', 'production_receipt', 'despatch_issue', 'material_issue',
  'material_return', 'adjustment', 'transfer_out', 'transfer_in',
  'supplier_return', 'allocation', 'stocktake', 'customer_return', 'warehouse_use', 'trim',
  'pallet_use', 'pallet_reuse'));
CREATE INDEX stock_movements_pallet_use_idx ON stock_movements (reference)
  WHERE type = 'pallet_use';

SELECT merge_pallet_type_duplicates();

-- 4. Every active size written as two numbers ("40 x 48") is stocked, with nothing on hand,
-- no minimum and no supplier: staff set those on Stock, Empty pallets. "Any", "Own", CHEP and
-- custom sizes are not RL's own stock.
WITH sizes AS (
  SELECT c.code, c.description,
         left('PALLET ' || upper(regexp_replace(btrim(c.description), '\s+', ' ', 'g')), 30)
           AS part_no
  FROM reference_codes c
  WHERE c.kind = 'pallet_type' AND c.active
    AND c.description ~* '^\s*[0-9]+(\.[0-9]+)?\s*[x×]\s*[0-9]+(\.[0-9]+)?\s*$'
    AND NOT EXISTS (SELECT 1 FROM empty_pallet_sizes e WHERE e.pallet_type_code = c.code)
),
added AS (
  INSERT INTO parts (part_no, kind, description, unit_code)
  SELECT part_no, 'other', 'Empty pallet ' || btrim(description), 'EAC' FROM sizes
  ON CONFLICT (part_no) DO NOTHING
  RETURNING id, part_no
)
INSERT INTO empty_pallet_sizes (part_id, pallet_type_code)
SELECT a.id, s.code FROM added a JOIN sizes s ON s.part_no = a.part_no;

SELECT track_live_changes();
