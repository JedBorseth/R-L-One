-- Compact view: smaller rows, titles and gaps on the office screens, which each person turns on
-- for themselves (`setCompactView`).
ALTER TABLE staff_preferences ADD COLUMN compact_view boolean NOT NULL DEFAULT false;
