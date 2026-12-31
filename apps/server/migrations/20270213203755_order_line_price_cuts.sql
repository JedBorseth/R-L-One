-- An order line's price typed below its quoted or approved price (docs/sales.md, "A price below
-- the quoted one"): why, and, under the minimum margin, the approval it waits for. Kept beside
-- the new item prices awaiting approval, which are asked about in the same place.
ALTER TABLE order_line_price_changes
  -- 'item': the price of an item the line was switched to. 'cut': a price typed below the one on
  -- file; `from_part_no` and `to_part_id` are then the line's own item.
  ADD COLUMN kind text NOT NULL DEFAULT 'item' CHECK (kind IN ('item', 'cut')),
  -- Why the price was cut, in the words of whoever typed it.
  ADD COLUMN reason text NOT NULL DEFAULT '',
  -- Why a cut waits for approval: its margin, or that nobody can work it out.
  ADD COLUMN approval_why text NOT NULL DEFAULT '',
  ADD CHECK (kind = 'item' OR reason <> ''),
  DROP CONSTRAINT order_line_price_changes_price_source_check,
  ADD CONSTRAINT order_line_price_changes_price_source_check
    CHECK (price_source IN ('break', 'band') OR (kind = 'cut' AND price_source = 'manual')),
  DROP CONSTRAINT order_line_price_changes_status_check,
  -- 'applied': a cut the line took at once, nobody's approval being needed.
  ADD CONSTRAINT order_line_price_changes_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')
           OR (kind = 'cut' AND status = 'applied'));
CREATE INDEX order_line_price_changes_line_idx ON order_line_price_changes (sales_order_line_id);
