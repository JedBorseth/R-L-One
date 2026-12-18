-- A box quote's blank size set by hand in the score editor (Change sheet size), changed or
-- reset, is kept in the quote's history: who and when.
ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated',
  'requoted', 'ai_reviewed', 'sheet_size'));
