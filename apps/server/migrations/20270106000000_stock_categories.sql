-- Stock categories (the Stock tabs): stock sheets, finished, rolls, trim, overrun, custom
-- sheets and other. Most come from a part's kind and is_stock_board; two are new.
--
-- Trim: reusable offcuts of board, kept by size like stock sheets. A trim part is a board
-- part (so issuing, booking and costing treat it as board) that is neither a stock sheet nor
-- the custom sheet of a job.
ALTER TABLE parts ADD COLUMN is_trim boolean NOT NULL DEFAULT false;
ALTER TABLE parts ADD CONSTRAINT parts_trim_is_board
  CHECK (NOT is_trim OR (kind = 'board' AND NOT is_stock_board));

-- Overrun: a job's leftover finished goods released to stock when it is completed. It is the
-- pallets job_leftovers names with disposition 'stock'; this index finds them.
CREATE INDEX job_leftovers_stock_pallet_idx ON job_leftovers (pallet_id)
  WHERE disposition = 'stock';
