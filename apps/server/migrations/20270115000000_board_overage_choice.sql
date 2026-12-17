-- Whoever issues stock board chooses how much extra goes out, 0 to 10% (docs/orderline-departures.md,
-- "Stock board is issued with an overage"), and the job remembers it. Null: not chosen yet, so
-- the job follows the company's standard (Setup > Company). 0: exactly the sheets it needs.
ALTER TABLE works_orders
  ADD COLUMN board_overage_pct numeric(5, 2)
    CHECK (board_overage_pct >= 0 AND board_overage_pct <= 10);

-- Jobs issued with the overage turned off keep needing only their exact sheets; every other job
-- goes on following the company's standard.
UPDATE works_orders SET board_overage_pct = 0 WHERE board_no_overage;

COMMENT ON COLUMN works_orders.board_no_overage IS
  'No longer read or written: replaced by board_overage_pct (0 = no overage).';

-- The standard cannot be more than what may be chosen.
UPDATE company_settings SET stock_board_overage_pct = 10 WHERE stock_board_overage_pct > 10;
ALTER TABLE company_settings
  DROP CONSTRAINT company_settings_stock_board_overage_pct_check,
  ADD CONSTRAINT company_settings_stock_board_overage_pct_check
    CHECK (stock_board_overage_pct >= 0 AND stock_board_overage_pct <= 10);
