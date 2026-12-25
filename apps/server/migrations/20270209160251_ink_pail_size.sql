-- Ink comes in pails (Trello card "make the ink default customer ink and measured in liters",
-- docs/ink.md). `pail_size` is what one pail holds, in the ink's own unit (20 for the 20 litre
-- pails RL buys); 0 = not bought in pails. Ink to order proposes whole pails, and Stock, Ink
-- shows stock as pails beside the litres. Nothing is converted: an ink keeps its unit and its
-- quantities.
ALTER TABLE ink_parts
  ADD COLUMN pail_size numeric(12, 3) NOT NULL DEFAULT 0 CHECK (pail_size >= 0);

-- Inks already stocked in litres come in the same 20 litre pails.
UPDATE ink_parts i SET pail_size = 20
FROM parts p
WHERE p.id = i.part_id AND p.unit_code = 'LTR';
