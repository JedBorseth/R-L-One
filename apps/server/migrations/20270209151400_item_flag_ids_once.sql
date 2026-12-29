-- Faster item flags: `item_flag_ids` worked the item's type out again for every row of
-- `item_type_flags`, on every row of every list that shows flags. The subquery makes Postgres
-- work it out once per item. The results are the same.
CREATE OR REPLACE FUNCTION item_flag_ids(p_spec_id integer, p_item_type text DEFAULT NULL)
  RETURNS integer[]
  LANGUAGE sql STABLE
  AS $$
    SELECT coalesce(array_agg(f.id ORDER BY f.id), '{}')
      FROM item_flags f
     WHERE f.id IN (
             SELECT t.flag_id FROM item_type_flags t
              WHERE t.item_type = (SELECT coalesce(p_item_type, spec_item_type(p_spec_id)))
             UNION
             SELECT sf.flag_id FROM spec_flags sf WHERE sf.spec_id = p_spec_id)
  $$;
