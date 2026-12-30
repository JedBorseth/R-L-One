-- A quote's History can say its type was changed (docs/quoting.md, "Changing a quote's type").
-- No quote on file changes: staff move them, one at a time or picked on the list.
ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected', 'approval_taken_back',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated',
  'requoted', 'ai_reviewed', 'sheet_size', 'type_changed'));
