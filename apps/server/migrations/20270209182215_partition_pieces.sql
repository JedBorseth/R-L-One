-- A partition is one item with one price, its long and short pieces tracked underneath (Trello
-- card 121, Mike, December 2026). It replaces the partition kits: a partition whose pieces are
-- cut separately is one item whose component 1 is the long pieces and component 2 the short
-- pieces, each on its own sheet, which Board to order, the job sheet and the job's board
-- already count.
--
-- pieces_per_unit, pieces2_per_unit: pieces of component 1 / 2 one unit takes (2 long and 3
--   short pieces for a 12 cell); 0 = the style's component quantity, as before.
-- sheet2_deckle_16ths, sheet2_chop_16ths: component 2's sheet (a die's sheet with its trim, or a
--   stock sheet); 0 = its blank times its number out, as before.
-- partition_pieces: the pieces and how they are cut, for the item page and the job sheet
--   (`SpecPartition`); null for anything else.
ALTER TABLE spec_versions
  ADD COLUMN pieces_per_unit integer NOT NULL DEFAULT 0 CHECK (pieces_per_unit >= 0),
  ADD COLUMN pieces2_per_unit integer NOT NULL DEFAULT 0 CHECK (pieces2_per_unit >= 0),
  ADD COLUMN sheet2_deckle_16ths integer NOT NULL DEFAULT 0 CHECK (sheet2_deckle_16ths >= 0),
  ADD COLUMN sheet2_chop_16ths integer NOT NULL DEFAULT 0 CHECK (sheet2_chop_16ths >= 0),
  ADD COLUMN partition_pieces jsonb,
  ADD CONSTRAINT spec_versions_sheet2_both
    CHECK ((sheet2_deckle_16ths = 0) = (sheet2_chop_16ths = 0));

-- The second sheet's index follows SECOND_SHEET_DECKLE and SECOND_SHEET_CHOP in
-- production/pieces.ts, which now read component 2's own sheet when it has one.
DROP INDEX spec_versions_second_sheet_idx;
CREATE INDEX spec_versions_second_sheet_idx
  ON spec_versions (
    (CASE WHEN sheet2_deckle_16ths > 0 THEN sheet2_deckle_16ths
          ELSE blank2_width_16ths * number_out_deckle2 END),
    (CASE WHEN sheet2_chop_16ths > 0 THEN sheet2_chop_16ths
          ELSE blank2_length_16ths * number_out_chop2 END))
  WHERE coalesce(blank2_width_16ths, 0) > 0 AND coalesce(blank2_length_16ths, 0) > 0;
