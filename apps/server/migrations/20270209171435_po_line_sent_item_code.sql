-- Board POs for a customer's item go to the supplier with a disguised item code after the PO
-- number (Trello card 120, packages/domain/src/PoItemCode.ts): PO 70158 for item ZZA1014 is
-- 70158-Z1014A. The code is worked out from the line's item until the PO is printed or marked
-- sent; then it is kept here, so it still matches the supplier's load tag if the item is
-- renumbered later. '' = sent without a code. NULL = not sent from RL One yet.
ALTER TABLE purchase_order_lines ADD COLUMN sent_item_code text;

-- Lines already printed or sent from RL One went without a code.
UPDATE purchase_order_lines l SET sent_item_code = ''
FROM purchase_orders po
WHERE po.po_no = l.po_no
  AND (po.printed_at IS NOT NULL
       OR EXISTS (SELECT 1 FROM purchase_order_sends ps WHERE ps.po_no = po.po_no));
