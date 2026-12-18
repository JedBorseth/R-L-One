-- The exchange rates a quote is priced with, saved with it (docs/quoting.md, "A quote's own
-- exchange rates"): the US$ buying rate its US$ price books are costed at (CA$ per US$) and
-- the US$ selling divisor its customer's copy divides by. A new quote starts with Setup's and
-- the person quoting may change either for that quote; re-opening, printing or sending it
-- later gives the same numbers whatever Setup's rates or the bank's do since. Null on quotes
-- saved before: they follow Setup's, as they did.
ALTER TABLE quotes
  ADD COLUMN fx_usdcad numeric(12, 6) CHECK (fx_usdcad > 0),
  ADD COLUMN usd_sell  numeric(12, 6) CHECK (usd_sell > 0);
