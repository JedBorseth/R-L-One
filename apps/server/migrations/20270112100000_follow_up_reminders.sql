-- Follow-up reminders on the bell (docs/notifications.md): someone is told when somebody else
-- gives them a CRM follow-up, and each working morning of their follow-ups that are due.

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'assigned', 'due'));

-- The CRM task an `assigned` or `due` notification is about.
ALTER TABLE notifications
  ADD COLUMN crm_task_id integer REFERENCES crm_tasks (id) ON DELETE CASCADE;
CREATE INDEX notifications_crm_task_idx ON notifications (crm_task_id)
  WHERE crm_task_id IS NOT NULL;

-- The due date its assignee was last reminded of. Moving the task to another day arms the
-- reminder again.
ALTER TABLE crm_tasks ADD COLUMN reminded_due_on date;

-- Follow-ups already overdue count as reminded, so the first morning brings only what falls
-- due from today, not the whole backlog.
UPDATE crm_tasks SET reminded_due_on = due_on
WHERE completed_at IS NULL AND due_on < (now() AT TIME ZONE 'America/Vancouver')::date;

-- A task done, or given to someone else, takes back the unread notifications about it that
-- no longer apply: all of them once it is done, the previous assignee's when it moves.
CREATE FUNCTION crm_task_notifications_follow() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications n
  WHERE n.crm_task_id = NEW.id
    AND n.read_at IS NULL
    AND (NEW.completed_at IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM auth_user u
                        WHERE u.id = n.user_id AND lower(u.email) = NEW.assigned_to));
  RETURN NULL;
END;
$$;

CREATE TRIGGER crm_tasks_notifications_follow
  AFTER UPDATE OF completed_at, assigned_to ON crm_tasks
  FOR EACH ROW
  WHEN (OLD.completed_at IS DISTINCT FROM NEW.completed_at
        OR OLD.assigned_to IS DISTINCT FROM NEW.assigned_to)
  EXECUTE FUNCTION crm_task_notifications_follow();
