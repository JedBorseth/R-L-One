-- A count made by pallet number remembers the pallet, so posting sets that pallet to its count
-- instead of taking a shortage off another one, and a pallet counted twice can be caught.
ALTER TABLE stocktake_counts ADD COLUMN pallet_id integer REFERENCES pallets (id);
CREATE INDEX stocktake_counts_pallet_idx ON stocktake_counts (pallet_id)
  WHERE pallet_id IS NOT NULL;

-- Counts already entered on a stocktake still being counted: the pallet is what was scanned
-- ("1234", "P1234"), read as `StocktakeRepo.palletNumber` reads it, unless a part has that number.
UPDATE stocktake_counts sc
SET pallet_id = pl.id
FROM stocktake_lines l
JOIN stocktakes s ON s.id = l.stocktake_id AND s.status = 'counting'
JOIN pallets pl ON pl.part_id = l.part_id
WHERE l.id = sc.line_id
  AND sc.scanned_code ~* '^(P|PAL|PALLET)?\s*#?\s*[0-9]{1,9}$'
  AND pl.id = substring(sc.scanned_code FROM '[0-9]{1,9}$')::integer
  AND NOT EXISTS (SELECT 1 FROM parts p WHERE upper(p.part_no) = upper(sc.scanned_code));

-- What posting moved the stock value by, at the cost of each pallet it changed. Empty on a
-- stocktake posted before this: its variance value is still worked out at the line's unit cost.
ALTER TABLE stocktake_lines ADD COLUMN posted_value numeric(18, 2);
