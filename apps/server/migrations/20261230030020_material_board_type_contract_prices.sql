-- PCKm001 Material Prices: a board grade's wall (single, double, triple or other), and the
-- Contract Prices flag on a supplier's price for a grade (prices agreed on a contract rather
-- than the supplier's list).
ALTER TABLE materials
  ADD COLUMN board_type text NOT NULL DEFAULT 'single'
    CHECK (board_type IN ('single', 'double', 'triple', 'other'));

-- Existing grades take their wall from the flute: one letter is single wall, two double,
-- three triple.
UPDATE materials SET board_type = CASE length(flute_code)
    WHEN 2 THEN 'double'
    WHEN 3 THEN 'triple'
    ELSE 'single'
  END
WHERE flute_code IS NOT NULL;

ALTER TABLE supplier_materials ADD COLUMN contract_prices boolean NOT NULL DEFAULT false;
