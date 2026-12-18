-- An item's internal notes: for the office, never printed. Converting a quote used to write
-- everything it worked out (quote, style, board, print, sheets to order, scores, the quote's
-- notes) into the item's job notes, and every job sheet printed it as a block of notes the
-- floor does not need. Those notes move to the internal notes.
ALTER TABLE spec_versions ADD COLUMN internal_notes text NOT NULL DEFAULT '';

-- A job still carrying the item's converted notes, unchanged, drops them from its job sheet.
-- One whose notes someone edited keeps them.
UPDATE works_orders w
SET job_notes = ''
FROM parts p
JOIN spec_versions v ON v.id = p.spec_version_id
WHERE w.part_id = p.id
  AND w.job_notes = v.job_notes
  AND v.job_notes LIKE 'From quote %';

UPDATE spec_versions
SET internal_notes = job_notes,
    job_notes = ''
WHERE job_notes LIKE 'From quote %';
