-- The sheet ordered for a spec's job, as a won quote worked it out (rl-erp `toJob`
-- materials): its size in sixteenths (0 when none is recorded) and whether it is a custom
-- size rather than a stock size.
ALTER TABLE spec_versions
  ADD COLUMN sheet_deckle_16ths integer NOT NULL DEFAULT 0 CHECK (sheet_deckle_16ths >= 0),
  ADD COLUMN sheet_chop_16ths integer NOT NULL DEFAULT 0 CHECK (sheet_chop_16ths >= 0),
  ADD COLUMN sheet_custom boolean NOT NULL DEFAULT false;
