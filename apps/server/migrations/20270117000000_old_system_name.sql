-- Staff no longer see the old system's product name: text the first import wrote, and the
-- import's user, call it "the old system" instead. Text staff typed themselves is left alone,
-- except for the placeholder notes the import wrote. On a database the import never loaded
-- (local, CI, staging) nothing matches.

CREATE FUNCTION old_system_unname(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(replace(replace(replace(replace(replace(t,
    'OrderlineBOX import: opening stock', 'Opening stock from the old system'),
    'Outdated OrderlineBOX import', 'Outdated import from the old system'),
    'From an OrderlineBOX spec', 'From an old-system spec'),
    'Placeholder: OrderlineBOX records', 'Placeholder: the old system''s records'),
    '(OrderlineBOX ', '(old code '),
    'OrderlineBOX', 'the old system')
$$;

UPDATE auth_user SET name = 'Old system import', email = 'old-system-import@rlpackaging.ca'
WHERE id = 'orderline-import';

UPDATE stock_movements SET reference = old_system_unname(reference),
  reason_text = old_system_unname(reason_text)
WHERE reference LIKE '%OrderlineBOX%' OR reason_text LIKE '%OrderlineBOX%';

UPDATE works_orders SET completion_reason = old_system_unname(completion_reason)
WHERE completion_reason LIKE '%OrderlineBOX%';

UPDATE price_increases SET notes = old_system_unname(notes) WHERE notes LIKE '%OrderlineBOX%';

UPDATE reference_codes SET description = old_system_unname(description)
WHERE description LIKE '%(OrderlineBOX %';

UPDATE styles SET description = old_system_unname(description)
WHERE description = 'From an OrderlineBOX spec';

UPDATE customers SET notes = old_system_unname(notes)
WHERE notes LIKE 'Placeholder: OrderlineBOX records%';

UPDATE suppliers SET notes = old_system_unname(notes)
WHERE notes LIKE 'Placeholder: OrderlineBOX records%';

-- Last, so it also covers the history rows the updates above just wrote.
UPDATE change_history SET changes = old_system_unname(changes::text)::jsonb
WHERE changes::text LIKE '%OrderlineBOX%';

DROP FUNCTION old_system_unname(text);
