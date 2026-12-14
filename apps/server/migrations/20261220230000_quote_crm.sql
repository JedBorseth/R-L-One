-- CRM around quotes and specs (go-live questionnaire S4, 2026-12-14): a follow-up task when a
-- quote is sent, a win rating on quotes, a potential annual value on specs, and lost reasons
-- as a pick list (docs/quoting.md, "CRM").

-- Lost reasons: a starting pick list. Codes RL One already has (imported from OrderlineBOX or
-- typed in Setup → Codes) are kept as they are.
INSERT INTO reference_codes (kind, code, description, sort_order) VALUES
  ('lost_reason', 'PRICE', 'Price', 10),
  ('lost_reason', 'LEADTIME', 'Lead time', 20),
  ('lost_reason', 'QUALITY', 'Quality', 30),
  ('lost_reason', 'COMPETITOR', 'Lost to competitor', 40),
  ('lost_reason', 'NONEED', 'No longer needed', 50),
  ('lost_reason', 'OTHER', 'Other', 90),
  -- OrderlineBOX's default follow-up task (crmdefaulttask T1).
  ('crm_task_type', 'T1', 'Follow up - telephone call', 0)
ON CONFLICT (kind, code) DO NOTHING;

-- Lost quotes recorded without a reason code: pick the reason their note names, else Other.
-- The note stays as written.
UPDATE quotes SET lost_reason_code = CASE
    WHEN lost_note ~* '(price|pric|expensive|cheaper|cost)' THEN 'PRICE'
    WHEN lost_note ~* '(lead ?time|too long|delivery date|turnaround)' THEN 'LEADTIME'
    WHEN lost_note ~* 'quality' THEN 'QUALITY'
    WHEN lost_note ~* '(competitor|went with|another supplier|other supplier)' THEN 'COMPETITOR'
    WHEN lost_note ~* '(no longer|not needed|cancel|no need)' THEN 'NONEED'
    ELSE 'OTHER'
  END
WHERE status = 'lost' AND lost_reason_code IS NULL;

-- Chance of winning, in OrderlineBOX's steps (0, 10, 20, 25, 33, 50, 66, 75, 80, 90, 100).
ALTER TABLE quotes
  ADD COLUMN win_rating_pct integer CHECK (win_rating_pct BETWEEN 0 AND 100);

-- Estimated value of the spec's business per year, CAD. On the spec, not a version: it is a
-- sales estimate that changes as the account does, and versions are frozen.
ALTER TABLE specs
  ADD COLUMN potential_value numeric(14, 2) CHECK (potential_value >= 0);

-- The quote a follow-up task chases. One open follow-up per quote; when a quote is requoted
-- and sent the open task moves to the new version instead of a second one being raised.
ALTER TABLE crm_tasks
  ADD COLUMN quote_id integer REFERENCES quotes (id) ON DELETE SET NULL;

CREATE UNIQUE INDEX crm_tasks_open_quote_idx ON crm_tasks (quote_id)
  WHERE quote_id IS NOT NULL AND completed_at IS NULL;

CREATE INDEX quotes_lost_reason_idx ON quotes (lost_reason_code) WHERE status = 'lost';
