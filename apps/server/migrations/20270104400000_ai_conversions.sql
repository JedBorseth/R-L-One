-- Items and quotes an AI read from an old file (a quote letter, a spec sheet) instead of a
-- person keying them in. They keep where they came from until someone checks them, and
-- nothing approves, sends or converts them before then.
-- See docs/orderline-departures.md ("AI-converted items and quotes").
--
-- `ai_source_file` is null for a record a person made. `ai_reviewed_at` is set when someone
-- marks the conversion checked; the rest is kept so the record still shows where it came from.

ALTER TABLE specs
  ADD COLUMN ai_source_file   text,
  ADD COLUMN ai_converted_at  timestamptz,
  ADD COLUMN ai_confidence    text CHECK (ai_confidence IN ('high', 'medium', 'low')),
  ADD COLUMN ai_notes         text NOT NULL DEFAULT '',
  ADD COLUMN ai_reviewed_at   timestamptz,
  ADD COLUMN ai_reviewed_by   text REFERENCES auth_user (id);
ALTER TABLE specs ADD CONSTRAINT specs_ai_conversion_check CHECK (
  (ai_source_file IS NULL) = (ai_converted_at IS NULL)
  AND (ai_source_file IS NULL) = (ai_confidence IS NULL)
  AND (ai_reviewed_at IS NULL OR ai_source_file IS NOT NULL)
);
CREATE INDEX specs_ai_unreviewed_idx ON specs (id)
  WHERE ai_source_file IS NOT NULL AND ai_reviewed_at IS NULL;

ALTER TABLE quotes
  ADD COLUMN ai_source_file   text,
  ADD COLUMN ai_converted_at  timestamptz,
  ADD COLUMN ai_confidence    text CHECK (ai_confidence IN ('high', 'medium', 'low')),
  ADD COLUMN ai_notes         text NOT NULL DEFAULT '',
  ADD COLUMN ai_reviewed_at   timestamptz,
  ADD COLUMN ai_reviewed_by   text REFERENCES auth_user (id);
ALTER TABLE quotes ADD CONSTRAINT quotes_ai_conversion_check CHECK (
  (ai_source_file IS NULL) = (ai_converted_at IS NULL)
  AND (ai_source_file IS NULL) = (ai_confidence IS NULL)
  AND (ai_reviewed_at IS NULL OR ai_source_file IS NOT NULL)
);
CREATE INDEX quotes_ai_unreviewed_idx ON quotes (id)
  WHERE ai_source_file IS NOT NULL AND ai_reviewed_at IS NULL;

-- Marking a quote's conversion checked is kept in its history.
ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated',
  'requoted', 'ai_reviewed'));

-- And an item's, in its history.
ALTER TABLE spec_events DROP CONSTRAINT spec_events_kind_check;
ALTER TABLE spec_events ADD CONSTRAINT spec_events_kind_check
  CHECK (kind IN ('copied_from', 'copied_to', 'moved', 'archived', 'restored', 'ai_reviewed'));
