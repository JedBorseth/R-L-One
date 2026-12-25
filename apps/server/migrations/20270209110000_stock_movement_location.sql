-- Where a pallet was at each stock movement, so finished stock valued as at a past day by
-- location counts it where it was that day, not where it is now.

ALTER TABLE stock_movements ADD COLUMN location_code text;

-- Movements already written. Only a move of a whole pallet changes its location, written as a
-- transfer out and then a transfer in, "From" the location it left. So each movement was at the
-- location the pallet's next move left, or, with none after it, where the pallet is now.
UPDATE stock_movements m
SET location_code = coalesce(
  (SELECT substr(n.reference, 6) FROM stock_movements n
   WHERE n.pallet_id = m.pallet_id AND n.id > m.id
     AND n.type = 'transfer_in' AND n.reference LIKE 'From %'
   ORDER BY n.id LIMIT 1),
  pl.location_code)
FROM pallets pl
WHERE pl.id = m.pallet_id;

-- A movement is at its pallet's location when it is written, whoever writes it.
CREATE FUNCTION stock_movement_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT location_code INTO NEW.location_code FROM pallets WHERE id = NEW.pallet_id;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movement_location BEFORE INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movement_location();

ALTER TABLE stock_movements ALTER COLUMN location_code SET NOT NULL;

-- The sheets a board decision put on a stock sheet are counted for each sheet on the stock lists.
CREATE INDEX board_decisions_stock_part_idx ON board_decisions (stock_part_id)
  WHERE stock_part_id IS NOT NULL;
