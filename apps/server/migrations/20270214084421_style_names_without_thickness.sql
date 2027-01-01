-- Converting a hex or chipboard quote added its style copied from the old system's only pad style
-- for solid board, name and all, so a 40pt or hex pad was called "Pad 10pt Flute". The styles added
-- that way are in no flute ('NA') or in hex ('HC'), which no thickness in points is: take it off
-- their names. The old system's own style is left as it is.
UPDATE styles
SET description = btrim(regexp_replace(
  description, '\s*\m\d{1,3}\s?pt\M(\s+flutes?\M)?', '', 'gi'))
WHERE flute_code IN ('NA', 'HC') AND description ~* '\m\d{1,3}\s?pt\s+flute';
