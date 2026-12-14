-- Requotes and the send log (rl-erp round 26; go-live questionnaire Q9).
--
-- A sent, won or lost quote is kept as sent. Changing it means a requote: a new quote with
-- its own number that points at the one it replaces (`requote_of_id`) and at the first quote
-- of the family (`family_id`, null on the first quote itself), with the reason.
--
-- Staff send quotes from their own email; each send is logged here with who it went to and
-- the prices as sent, so RL One can show (and later email) exactly what the customer got.

ALTER TABLE quotes
  ADD COLUMN requote_of_id  integer REFERENCES quotes (id) ON DELETE SET NULL,
  ADD COLUMN family_id      integer REFERENCES quotes (id) ON DELETE SET NULL,
  ADD COLUMN requote_reason text NOT NULL DEFAULT '';

CREATE INDEX quotes_family_idx ON quotes ((coalesce(family_id, id)));
CREATE INDEX quotes_requote_of_idx ON quotes (requote_of_id) WHERE requote_of_id IS NOT NULL;

CREATE TABLE quote_sends (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id    integer NOT NULL REFERENCES quotes (id) ON DELETE CASCADE,
  -- Email addresses as typed; may be empty when staff only record that it was sent.
  recipients  text[] NOT NULL DEFAULT '{}',
  note        text NOT NULL DEFAULT '',
  -- The breaks as sent: [{quantity, unitPrice, total}].
  prices      jsonb NOT NULL DEFAULT '[]',
  sent_at     timestamptz NOT NULL DEFAULT now(),
  sent_by     text REFERENCES auth_user (id)
);

CREATE INDEX quote_sends_quote_idx ON quote_sends (quote_id, id);

ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated',
  'requoted'));
