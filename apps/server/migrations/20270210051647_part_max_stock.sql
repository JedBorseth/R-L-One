-- The most of a part to keep, for the finished stock cover review: stock past it is flagged, and
-- a stock job proposed from the review tops the item up to it. NULL = no maximum.
ALTER TABLE parts ADD COLUMN max_stock numeric(14, 2) CHECK (max_stock > 0);
