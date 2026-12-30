-- Rolls are traced by the PO they came in on, as board is ("Trace a board PO"). Goods in now stamps
-- it; rolls received before get it from their receipt.
UPDATE pallets pa
SET po_ref = pol.po_no::text
FROM goods_receipt_lines gl
JOIN purchase_order_lines pol ON pol.id = gl.po_line_id
JOIN parts p ON p.id = pol.part_id
WHERE gl.id = pa.source_grn_line_id
  AND p.kind = 'roll'
  AND pa.po_ref IS NULL;

COMMENT ON COLUMN pallets.po_ref IS
  'Board, roll and trim lots: the board PO number on the supplier''s load tag (for trim, the PO '
  'the sheets were first bought on). NULL = PO unknown. Not used for finished goods.';
