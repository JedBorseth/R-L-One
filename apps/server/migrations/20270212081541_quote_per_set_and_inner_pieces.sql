-- A quote's prices can print "per set" (kits, partitions, sets of parts), beside each and per
-- thousand. Existing quotes keep the unit they have.
ALTER TABLE quotes DROP CONSTRAINT quotes_price_unit_check;
ALTER TABLE quotes ADD CONSTRAINT quotes_price_unit_check
  CHECK (price_unit IN ('each', 'per_m', 'per_set'));

-- Inner sleeves glued in one laminated box: 2 when the box is joined from two sheets, so each
-- half has its own (docs/quoting.md, "One box from two sheets"). The job sheet, the board to
-- order and the job's board count them. Every existing item keeps one a box, as it was counted.
ALTER TABLE spec_versions
  ADD COLUMN inner_pieces integer NOT NULL DEFAULT 1 CHECK (inner_pieces BETWEEN 1 AND 12);
