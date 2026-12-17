-- Each person's own dashboards: for each dashboard they changed, the panels to show in order
-- ([{"dashboard": "sales", "panels": ["queues", "readyToSend", ...]}]). A dashboard not listed
-- shows its role's default.
ALTER TABLE staff_preferences ADD COLUMN dashboards jsonb NOT NULL DEFAULT '[]';

-- Which follow-up of a sent quote a CRM task is: 1 the first (quoting settings `followUpDays`),
-- 2 the second (`secondFollowUpDays`). Null for other tasks. (A deleted quote leaves its
-- tasks with no quote, so this can outlive `quote_id`.)
ALTER TABLE crm_tasks ADD COLUMN quote_follow_up smallint CHECK (quote_follow_up IN (1, 2));
UPDATE crm_tasks SET quote_follow_up = 1 WHERE quote_id IS NOT NULL;

-- A quote may now have two open follow-ups, one of each.
DROP INDEX crm_tasks_open_quote_idx;
CREATE UNIQUE INDEX crm_tasks_open_quote_idx ON crm_tasks (quote_id, quote_follow_up)
  WHERE quote_id IS NOT NULL AND completed_at IS NULL;
-- A rep's due follow-ups (the dashboard's Quote follow-ups).
CREATE INDEX crm_tasks_open_quote_due_idx ON crm_tasks (assigned_to, due_on)
  WHERE quote_id IS NOT NULL AND completed_at IS NULL;
