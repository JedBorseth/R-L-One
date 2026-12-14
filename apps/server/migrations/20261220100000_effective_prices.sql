-- Selling prices (go-live questionnaire Q1-Q3, Q6, Q7, 2026-12-14).
--
-- 1. A customer price increase takes effect on its effective date. Approving it (the
--    `applied` status) still writes the new prices to the spec breaks and price bands and
--    records every old and new price in `price_increase_changes`; `price_on` reads a break or
--    band price as it stood on a date, so an order dated before the effective date is priced
--    at the old price and one dated on or after it at the new one. No scheduled job.
-- 2. An order line records where its price came from, the increase it carries and the price
--    before that increase, so an authorised person can roll it back, recorded on the line.
-- 3. A spec quantity break can carry a minimum order value; a line priced below it is
--    refused unless someone accepts it, recorded on the line.

ALTER TABLE spec_qty_breaks
  ADD COLUMN min_order_value numeric(14, 2) CHECK (min_order_value >= 0);

ALTER TABLE sales_order_lines
  -- Where the price came from: the spec's quantity break (first order), the customer's price
  -- bands (repeats) or keyed by hand. Null on lines entered before this was kept.
  ADD COLUMN price_source text CHECK (price_source IN ('break', 'band', 'manual')),
  -- The latest customer price increase the price includes, and the price before it.
  ADD COLUMN price_increase_id integer REFERENCES price_increases (id) ON DELETE SET NULL,
  ADD COLUMN pre_increase_price numeric(14, 4),
  -- An exception: the line put back to its pre-increase price.
  ADD COLUMN rolled_back_increase_id integer REFERENCES price_increases (id) ON DELETE SET NULL,
  ADD COLUMN rolled_back_from numeric(14, 4),
  ADD COLUMN rolled_back_at timestamptz,
  ADD COLUMN rolled_back_by text REFERENCES auth_user (id),
  ADD COLUMN rollback_reason text NOT NULL DEFAULT '',
  -- The minimum order value of the break the line was priced at, when the line was below it
  -- and someone accepted that.
  ADD COLUMN below_min_order_value numeric(14, 2),
  ADD COLUMN below_min_accepted_by text REFERENCES auth_user (id),
  ADD CHECK (rolled_back_at IS NULL OR (rolled_back_from IS NOT NULL AND btrim(rollback_reason) <> ''));

CREATE INDEX sales_order_lines_price_increase_idx
  ON sales_order_lines (price_increase_id) WHERE price_increase_id IS NOT NULL;
CREATE INDEX sales_order_lines_rolled_back_idx
  ON sales_order_lines (rolled_back_increase_id) WHERE rolled_back_increase_id IS NOT NULL;

-- The price of a spec break (`spec_break`, key = spec version id, sub = seq) or a customer
-- price band (`customer_band`, key = customer price id, sub = from qty) on a date, given its
-- current price:
--   price         the current price, or, while an applied increase that raised it has not
--                 yet taken effect on that date, the price before the earliest such increase;
--   increase_id   the latest increase in effect on that date that raised it;
--   before_price  the price before that increase.
-- A price changed by hand after its last increase is taken as it is.
CREATE FUNCTION price_on(p_target text, p_key integer, p_sub integer, p_current numeric,
                         p_on date)
RETURNS TABLE (price numeric, increase_id integer, before_price numeric)
LANGUAGE sql STABLE AS $$
  WITH ch AS (
    SELECT c.id, c.increase_id, c.old_price, c.new_price, pi.effective_date
    FROM price_increase_changes c
    JOIN price_increases pi ON pi.id = c.increase_id
    WHERE pi.status = 'applied' AND c.target = p_target
      AND ((p_target = 'spec_break' AND c.spec_version_id = p_key AND c.seq = p_sub)
           OR (p_target = 'customer_band' AND c.customer_price_id = p_key AND c.from_qty = p_sub))
  ), latest AS (
    SELECT new_price FROM ch ORDER BY id DESC LIMIT 1
  ), pending AS (
    SELECT old_price FROM ch WHERE effective_date > p_on ORDER BY effective_date, id LIMIT 1
  ), in_effect AS (
    SELECT increase_id, old_price FROM ch WHERE effective_date <= p_on
    ORDER BY effective_date DESC, id DESC LIMIT 1
  ), tracked AS (
    SELECT p_current IS NOT NULL AND (SELECT new_price FROM latest) = p_current AS ok
  )
  SELECT CASE WHEN tracked.ok THEN coalesce((SELECT old_price FROM pending), p_current)
              ELSE p_current END,
         CASE WHEN tracked.ok THEN (SELECT increase_id FROM in_effect) END,
         CASE WHEN tracked.ok THEN (SELECT old_price FROM in_effect) END
  FROM tracked
$$;
