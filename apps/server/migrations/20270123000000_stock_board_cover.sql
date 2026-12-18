-- Re-ordering board stock from usage (Trello card "Re-ordering stock board: show MSF and price
-- breaks, and suggest an order quantity from usage"). Every column is new and nullable or has a
-- default, so existing suppliers and parts keep working as before.
--
-- Supplier board terms:
-- board_lead_days: days from ordering board to it arriving; NULL = the company's purchase lead
--   time (Setup > Lead times).
-- board_cover_weeks: weeks of usage to order on top of the lead time; NULL = 4 weeks.
-- board_max_cover_weeks: an order taking a size past this many weeks of cover is flagged;
--   NULL = 8 weeks.
-- board_breaks_per_order: the supplier's price breaks count the whole order's area, not each
--   line's. Off for every existing supplier, so board POs are priced exactly as before.
ALTER TABLE suppliers
  ADD COLUMN board_lead_days integer CHECK (board_lead_days BETWEEN 0 AND 365),
  ADD COLUMN board_cover_weeks numeric(5, 1) CHECK (board_cover_weeks BETWEEN 0 AND 104),
  ADD COLUMN board_max_cover_weeks numeric(5, 1) CHECK (board_max_cover_weeks BETWEEN 0 AND 104),
  ADD COLUMN board_breaks_per_order boolean NOT NULL DEFAULT false;

-- A stock sheet size's own re-order settings, over its supplier's:
-- cover_weeks, max_cover_weeks: as the supplier's above, for this size; NULL = the supplier's.
-- order_multiple: sheets in a bundle or pallet, which a suggested order is rounded up to;
--   NULL = whole sheets.
ALTER TABLE parts
  ADD COLUMN cover_weeks numeric(5, 1) CHECK (cover_weeks BETWEEN 0 AND 104),
  ADD COLUMN max_cover_weeks numeric(5, 1) CHECK (max_cover_weeks BETWEEN 0 AND 104),
  ADD COLUMN order_multiple integer CHECK (order_multiple > 0);

-- Usage per size: board issued to jobs over the last 52 weeks.
CREATE INDEX IF NOT EXISTS material_issues_part_issued_idx
  ON material_issues (part_id, issued_at);
