-- Board that came in as another size or grade than its PO asked for: what the receiver wrote.
-- Null on every other pallet, and again once somebody accepts the sheets. While it is set they
-- cover no job and are not offered from stock.
ALTER TABLE pallets ADD COLUMN not_as_ordered text CHECK (btrim(not_as_ordered) <> '');

-- Goods that are not what was ordered ask the supplier for credit.
ALTER TABLE purchase_follow_ups DROP CONSTRAINT purchase_follow_ups_reason_check;
ALTER TABLE purchase_follow_ups ADD CONSTRAINT purchase_follow_ups_reason_check
  CHECK (reason IN ('damaged', 'over_received', 'short', 'returned', 'wrong_goods'));
