-- The second sheet of a two-piece item, for that board's demand on the stock lists (stock/figures.ts).
-- Without it every board part reads every spec cut from a stock board. Adds an index only.
-- The expressions are SECOND_SHEET_DECKLE, SECOND_SHEET_CHOP and HAS_SECOND_COMPONENT in
-- production/pieces.ts: Postgres uses the index only while they match.
CREATE INDEX spec_versions_second_sheet_idx
  ON spec_versions ((blank2_width_16ths * number_out_deckle2), (blank2_length_16ths * number_out_chop2))
  WHERE coalesce(blank2_width_16ths, 0) > 0 AND coalesce(blank2_length_16ths, 0) > 0;
