-- The order line's price before this BOL raised it to a customer price increase in effect on its
-- ship date, so cancelling the BOL puts the order back (docs/departures.md, "Price increases apply
-- by ship date"): { price, increaseId, beforePrice } as they were, and the { toPrice, toIncreaseId }
-- it was raised to. Null for a BOL that raised nothing.
ALTER TABLE despatch_lines ADD COLUMN raised_from jsonb
  CHECK (jsonb_typeof(raised_from) = 'object');
