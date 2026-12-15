-- Stock parity (PCKt012, PCKp020/PCKp021).
--
-- A pallet can be put in a warehouse when stock is transferred to it (Transfer Spec Stock asks
-- for a location and a warehouse). Existing pallets keep no warehouse: the default one.
ALTER TABLE pallets
  ADD COLUMN warehouse_code text,
  ADD COLUMN warehouse_k text GENERATED ALWAYS AS ('warehouse') STORED,
  ADD FOREIGN KEY (warehouse_k, warehouse_code) REFERENCES reference_codes (kind, code);

-- Numbered count sheets: a stocktake's count list is split into sheets, one or more per
-- location, of at most lines_per_sheet lines (null = one sheet per location). Lines of
-- stocktakes frozen before this have no sheet, nor do lines for stock found during a count.
ALTER TABLE stocktakes
  ADD COLUMN lines_per_sheet integer CHECK (lines_per_sheet > 0);
ALTER TABLE stocktake_lines
  ADD COLUMN sheet_no integer CHECK (sheet_no > 0);
