-- Stock board is issued with an overage (docs/orderline-departures.md, "Stock board is issued
-- with an overage"): a job cut from stock sheets is issued the sheets it needs plus this
-- percentage, rounded up, unless the person issuing turns the overage off. Board bought for a
-- job is ordered at the sheets it needs and gets none. Edited on Setup > Company.
ALTER TABLE company_settings
  ADD COLUMN stock_board_overage_pct numeric(5, 2) NOT NULL DEFAULT 5
    CHECK (stock_board_overage_pct >= 0 AND stock_board_overage_pct <= 25);

-- Set when the job's board was last issued with "Add overage" turned off: the job then needs
-- only its exact sheets, and is not shown as short of the overage.
ALTER TABLE works_orders
  ADD COLUMN board_no_overage boolean NOT NULL DEFAULT false;
