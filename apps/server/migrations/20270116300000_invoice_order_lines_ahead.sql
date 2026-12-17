-- Billing order lines ahead of despatch on a manual invoice (docs/orderline-departures.md,
-- "Manual invoices from an open order").
--
-- A manual invoice line picked from an open sales order bills that order line ahead: it
-- counts as invoiced on the order, and the despatch that later ships the goods bills only
-- what was not billed ahead. Per order line, what is billed ahead and not yet shipped is
--   the quantity on such lines of manual invoices not void
--   - what credit notes not void gave back (prebill_released_qty)
--   - what despatches not cancelled shipped against it (prebilled_qty).
-- Imported OrderlineBOX manual invoices name order lines too, but never bill them ahead.
ALTER TABLE invoice_lines
  ADD COLUMN bills_ahead boolean NOT NULL DEFAULT false,
  ADD COLUMN prebill_released_qty numeric(14, 2) NOT NULL DEFAULT 0
    CHECK (prebill_released_qty >= 0),
  ADD CHECK (NOT bills_ahead OR sales_order_line_id IS NOT NULL);

ALTER TABLE despatch_lines
  ADD COLUMN prebilled_qty numeric(14, 2) NOT NULL DEFAULT 0 CHECK (prebilled_qty >= 0);

CREATE INDEX invoice_lines_bills_ahead_idx ON invoice_lines (sales_order_line_id)
  WHERE bills_ahead;
