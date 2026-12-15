-- A CRM task type can be the Initial Default Task (OrderlineBOX PCKm022 `defaulttask`): the task
-- raised to follow a quote up when it is sent. Mark the one the quoting settings follow up with
-- (OrderlineBOX's crmdefaulttask, T1, when the settings name none), so nothing changes today.
UPDATE reference_codes
SET attributes = attributes || '{"defaultTask": true}', updated_at = now()
WHERE kind = 'crm_task_type'
  AND code = coalesce((SELECT value ->> 'followUpTaskType' FROM quoting_settings WHERE id = 1),
                      'T1');
