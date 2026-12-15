-- Price increases: the limits OrderlineBOX's global changes offer (PCKs005, PCKm004).
--
-- A supplier increase (PCKs005) can be limited to some of its book's grades and round the new
-- grade prices: none (4 dp, as before), to the nearest whole unit of the book's currency, up
-- to the next one or down to the one below.
--
-- A customer increase (PCKm004) can be limited to the specs of one style, corrugated or
-- non-corrugated products (the style's `non_corrugated` flag), specs with stock on hand,
-- live specs only or pending specs only, and specs raised before a date; and it says whether
-- it may cover prospects.

ALTER TABLE price_increases
  ADD COLUMN grade_ids text[] NOT NULL DEFAULT '{}',
  ADD COLUMN rounding text NOT NULL DEFAULT 'none'
    CHECK (rounding IN ('none', 'nearest', 'up', 'down')),
  ADD COLUMN style_no text,
  ADD COLUMN product_type text NOT NULL DEFAULT 'all'
    CHECK (product_type IN ('all', 'corrugated', 'non_corrugated')),
  ADD COLUMN spec_status text NOT NULL DEFAULT 'current'
    CHECK (spec_status IN ('current', 'live', 'pending')),
  ADD COLUMN stocked_only boolean NOT NULL DEFAULT false,
  ADD COLUMN raised_before date,
  ADD COLUMN include_prospects boolean NOT NULL DEFAULT false;
