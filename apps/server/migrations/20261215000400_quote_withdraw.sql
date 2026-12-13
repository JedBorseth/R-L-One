-- Withdrawing a quote from approval (rl-erp's "Withdraw"): the author or an approver takes a
-- submitted quote back to no approval, recorded as a 'withdrawn' event.
ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated'));
