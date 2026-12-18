-- Compact view becomes the office default: most staff prefer the dense, table-like screens
-- they had in OrderlineBOX. Everyone starts with it on; anyone can still turn it off.
ALTER TABLE staff_preferences ALTER COLUMN compact_view SET DEFAULT true;
UPDATE staff_preferences SET compact_view = true WHERE NOT compact_view;
