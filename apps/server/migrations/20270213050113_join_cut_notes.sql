-- The old system kept notes as lines of 30 letters, cut wherever the 30th fell: through words
-- ("INSTRUCTIO" / "NS") and through numbers ("6" / ".375"). The import kept those cuts as line
-- breaks, and job sheets printed them. This joins them back, once, for the notes that came from
-- the import; the import itself now joins them (orderline-import/mapping.ts, `noteText`).
--
-- A cut line is exactly 30 letters, spaces and all, with at most 30 on the next, so joining puts
-- back what was typed. One padded out with spaces was a line of its own and stays one.

CREATE FUNCTION pg_temp.join_cut_lines(note text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(string_agg(
    CASE
      WHEN next IS NULL THEN line
      WHEN length(line) = 30 AND length(next) <= 30 AND line !~ '\s\s$' THEN line
      WHEN length(line) = 30 AND length(next) <= 30 THEN rtrim(line) || E'\n'
      ELSE line || E'\n'
    END, '' ORDER BY n), '')
  FROM (
    SELECT line, n, lead(line) OVER (ORDER BY n) AS next
    FROM regexp_split_to_table(note, E'\n') WITH ORDINALITY AS l(line, n)
  ) lines
$$;

-- Notes the import wrote, wherever they have been copied since: to newer versions of the item,
-- to another item and to jobs. Contacts' notes were kept, and cut, the same way.
CREATE TEMP TABLE cut_notes AS
SELECT DISTINCT n.note, pg_temp.join_cut_lines(n.note) AS joined
FROM (
  SELECT v.id, v.spec_id, unnest(ARRAY[v.job_notes, v.special_requirements, v.external_notes]) AS note
  FROM spec_versions v
  WHERE v.created_by = 'orderline-import'
     OR v.spec_id IN (SELECT target_id FROM orderline_import_keys WHERE entity = 'spec')
  UNION ALL
  SELECT w.wo_no, NULL, unnest(ARRAY[w.job_notes, w.special_requirements])
  FROM works_orders w
  LEFT JOIN parts p ON p.id = w.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  WHERE w.created_by = 'orderline-import'
     OR v.spec_id IN (SELECT target_id FROM orderline_import_keys WHERE entity = 'spec')
  UNION ALL
  SELECT c.id, NULL, c.notes FROM contacts c
  WHERE c.id IN (SELECT target_id FROM orderline_import_keys WHERE entity = 'contact')
  UNION ALL
  SELECT c.id, NULL, c.notes FROM supplier_contacts c
  WHERE c.id IN (SELECT target_id FROM orderline_import_keys WHERE entity = 'supplier_contact')
) n
WHERE n.note LIKE E'%\n%' AND pg_temp.join_cut_lines(n.note) <> n.note;

UPDATE spec_versions v SET job_notes = c.joined FROM cut_notes c WHERE v.job_notes = c.note;
UPDATE spec_versions v SET special_requirements = c.joined FROM cut_notes c
WHERE v.special_requirements = c.note;
UPDATE spec_versions v SET external_notes = c.joined FROM cut_notes c WHERE v.external_notes = c.note;
UPDATE works_orders w SET job_notes = c.joined FROM cut_notes c WHERE w.job_notes = c.note;
UPDATE works_orders w SET special_requirements = c.joined FROM cut_notes c
WHERE w.special_requirements = c.note;
UPDATE contacts t SET notes = c.joined FROM cut_notes c WHERE t.notes = c.note;
UPDATE supplier_contacts t SET notes = c.joined FROM cut_notes c WHERE t.notes = c.note;

DROP TABLE cut_notes;
