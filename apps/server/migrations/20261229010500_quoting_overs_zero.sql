-- RL orders board for quantity ÷ number up, with no overs on top. The 3% default came from
-- rl-erp's code default (SO_DEFAULT_OVERS), not from RL, and the rl-erp importer copied it
-- into the stored settings. Set a stored 3 to 0; any other value was set by hand and stays.
UPDATE quoting_settings
SET value = jsonb_set(value, '{oversPct}', '0'::jsonb)
WHERE jsonb_typeof(value -> 'oversPct') = 'number'
  AND (value ->> 'oversPct')::numeric = 3;
