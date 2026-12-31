-- A quote's History can say an order has paid for its tooling since, or no longer does
-- (docs/quoting.md, "Billed once"). No quote on file changes here: each is checked when it is next saved, sent or converted.
ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected', 'approval_taken_back',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated',
  'requoted', 'ai_reviewed', 'sheet_size', 'type_changed', 'tooling_paid', 'tooling_billed_again'));
