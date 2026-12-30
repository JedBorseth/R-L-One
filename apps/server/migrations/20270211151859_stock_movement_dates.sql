-- The day a stock movement happened, which is the day on its document: the receipt, BOL, issue,
-- return, count or adjustment. `occurred_at` stays the time it was keyed. Stock is valued as at a
-- past day by this date, so paperwork keyed in January and dated December counts in December.

ALTER TABLE stock_movements ADD COLUMN moved_on date;

UPDATE stock_movements
SET moved_on = (occurred_at AT TIME ZONE 'America/Vancouver')::date;

-- Movements already written take their document's date.
UPDATE stock_movements m SET moved_on = g.received_on
FROM pallets pl
JOIN goods_receipt_lines gl ON gl.id = pl.source_grn_line_id
JOIN goods_receipts g ON g.grn_no = gl.grn_no
WHERE pl.id = m.pallet_id AND m.type = 'goods_receipt' AND m.quantity_delta > 0;

UPDATE stock_movements m SET moved_on = d.despatch_date
FROM despatch_notes d
WHERE m.type = 'despatch_issue' AND m.reference = 'BOL ' || d.despatch_no;

-- A BOL dated ahead and cancelled before its day: the goods come back no earlier than they left.
UPDATE stock_movements m SET moved_on = greatest(m.moved_on, d.despatch_date)
FROM despatch_notes d
WHERE m.type = 'adjustment' AND m.reference = 'Cancel BOL ' || d.despatch_no;

UPDATE stock_movements m SET moved_on = (r.received_at AT TIME ZONE 'America/Vancouver')::date
FROM pallets pl JOIN job_receipts r ON r.id = pl.source_job_receipt_id
WHERE pl.id = m.pallet_id AND m.type = 'production_receipt' AND m.quantity_delta > 0
  AND m.reference NOT LIKE '% amended';

UPDATE stock_movements m
SET moved_on = (i.issued_at AT TIME ZONE 'America/Vancouver')::date
FROM material_issues i
WHERE m.type = 'material_issue' AND i.reversal_of IS NULL AND i.pallet_id = m.pallet_id
  AND i.quantity = -m.quantity_delta AND m.reference = 'WO ' || i.wo_no || ' material issue';

UPDATE stock_movements m SET moved_on = greatest(r.returned_on, d.despatch_date)
FROM customer_return_lines rl
JOIN customer_returns r ON r.id = rl.return_id
JOIN despatch_notes d ON d.despatch_no = r.despatch_no
WHERE rl.pallet_id = m.pallet_id AND m.type = 'customer_return' AND m.quantity_delta > 0;

-- A cancelled return to a supplier never happened: both halves take the return's date.
UPDATE stock_movements m SET moved_on = r.returned_on
FROM supplier_returns r
WHERE m.type = 'supplier_return'
  AND (m.reference LIKE 'Return ' || r.id || ' / %'
       OR m.reference LIKE 'Return ' || r.id || ' cancelled / %');

-- The first day a pallet can have moved on: the day its stock came to be. A pallet split or moved
-- off another held that one's stock before, so it counts from the first pallet, or from when its
-- part was first in stock.
CREATE FUNCTION pallet_first_moved_on(pallet integer) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN f.type IS DISTINCT FROM 'transfer_in' THEN f.moved_on
    ELSE coalesce(
      (SELECT min(m.moved_on) FROM pallets pl JOIN stock_movements m ON m.pallet_id = pl.split_from
       WHERE pl.id = pallet),
      (SELECT min(m.moved_on) FROM stock_movements m WHERE m.part_id = f.part_id))
    END
  FROM (SELECT type, moved_on, part_id FROM stock_movements
        WHERE pallet_id = pallet ORDER BY id LIMIT 1) f
$$;

-- Goods booked in on one day and shipped on a BOL dated before it were never in stock between.
UPDATE stock_movements m SET moved_on = f.first_on
FROM (SELECT id, pallet_first_moved_on(pallet_id) AS first_on FROM stock_movements) f
WHERE f.id = m.id AND m.moved_on < f.first_on;

ALTER TABLE stock_movements ALTER COLUMN moved_on SET NOT NULL;
CREATE INDEX stock_movements_part_moved_idx ON stock_movements (part_id, moved_on);

-- Every movement gets a date, whoever writes it: the one given, else the day it was keyed, and
-- never before the pallet's stock came to be.
CREATE FUNCTION stock_movement_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.moved_on := greatest(coalesce(NEW.moved_on,
                                    (NEW.occurred_at AT TIME ZONE 'America/Vancouver')::date),
                           pallet_first_moved_on(NEW.pallet_id));
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movement_date BEFORE INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movement_date();
