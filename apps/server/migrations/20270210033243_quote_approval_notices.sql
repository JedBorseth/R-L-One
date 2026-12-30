-- Quote approvals reach the people they wait on (docs/notifications.md, "Quote approvals"), and
-- an imported quote belongs to whoever took it on (docs/quoting.md, "Approval").

-- One more reason to be told: a quote waits for your approval, or yours was answered.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'watched', 'change', 'assigned', 'due', 'problem',
                  'approval'));

-- A quote submitted, answered, withdrawn or deleted takes back the unread notices about the step
-- before: nobody opens a quote to approve that a colleague has answered. A morning reminder of
-- several quotes opens the list, not one of them, and stays.
CREATE FUNCTION quote_approval_notices_follow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications
  WHERE kind = 'approval' AND read_at IS NULL
    AND record_kind = 'quote' AND record_key = OLD.quote_no::text
    AND path = '/quotes/' || OLD.quote_no;
  RETURN NULL;
END $$;
CREATE TRIGGER quote_approval_notices_follow AFTER UPDATE OF approval_status ON quotes
  FOR EACH ROW WHEN (OLD.approval_status IS DISTINCT FROM NEW.approval_status)
  EXECUTE FUNCTION quote_approval_notices_follow();
CREATE TRIGGER quote_approval_notices_forget AFTER DELETE ON quotes
  FOR EACH ROW EXECUTE FUNCTION quote_approval_notices_follow();
CREATE INDEX notifications_approval_idx ON notifications (record_key)
  WHERE kind = 'approval' AND read_at IS NULL;

-- Old quotes the import made, already priced, submitted or checked by a person, become that
-- person's, as they do from now on. Those nobody has touched stay the import's.
UPDATE quotes q SET created_by = taken.by
FROM (
  SELECT i.id,
         coalesce(
           nullif(i.priced_by, 'quote-import'),
           (SELECT e.created_by FROM quote_events e
            WHERE e.quote_id = i.id AND e.action = 'submitted'
              AND e.created_by <> 'quote-import'
            ORDER BY e.id DESC LIMIT 1),
           nullif(i.ai_reviewed_by, 'quote-import')
         ) AS by
  FROM quotes i WHERE i.created_by = 'quote-import'
) taken
WHERE q.id = taken.id AND taken.by IS NOT NULL;
