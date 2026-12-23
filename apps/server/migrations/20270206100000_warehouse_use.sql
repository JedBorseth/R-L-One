-- Stock boxes RL's own warehouse team uses (Trello "Stock boxes: Used in warehouse button").
-- A part can be marked as used in our warehouse, so those parts list together, and taking
-- stock for the warehouse's own use is a stock movement of its own: not an adjustment (a count
-- correction) and not a shipment.
ALTER TABLE parts ADD COLUMN warehouse_use boolean NOT NULL DEFAULT false;
CREATE INDEX parts_warehouse_use_idx ON parts (id) WHERE warehouse_use;

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type IN (
  'goods_receipt', 'production_receipt', 'despatch_issue', 'material_issue',
  'material_return', 'adjustment', 'transfer_out', 'transfer_in',
  'supplier_return', 'allocation', 'stocktake', 'customer_return', 'warehouse_use'));
