-- A contact log instead of the one-row sales diary, and CRM tasks assigned to staff.
--
-- OrderlineBOX's sales diary is a set of fields on the customer (last contact, contacted
-- by, follow-up, next contact, outcome) that each save overwrites, alongside CRM tasks that
-- do the follow-up job properly. Contacts are now rows in `customer_activities`; follow-ups
-- are CRM tasks; last contact / quote / order dates are worked out, not stored.
-- CRM tasks name their assignee by staff email instead of free text.
-- See docs/orderline-departures.md ("Contact log" and "People are users").

CREATE TABLE customer_activities (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code  text NOT NULL REFERENCES customers (code),
  occurred_on    date NOT NULL,
  contact_id     integer REFERENCES contacts (id),
  outcome_code   text,
  outcome_k      text GENERATED ALWAYS AS ('outcome') STORED,
  notes          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (outcome_k, outcome_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX customer_activities_customer_idx ON customer_activities (customer_code, occurred_on);

INSERT INTO customer_activities (customer_code, occurred_on, outcome_code, notes)
SELECT code, last_contact_on, outcome_code,
       'From the sales diary' || coalesce('; contacted by ' || nullif(trim(contacted_by), ''), '')
FROM customers WHERE last_contact_on IS NOT NULL;

ALTER TABLE customers
  DROP COLUMN last_contact_on,
  DROP COLUMN contacted_by,
  DROP COLUMN follow_up_on,
  DROP COLUMN next_contact_on,
  DROP COLUMN outcome_code,
  DROP COLUMN outcome_k,
  DROP COLUMN last_quote_on,
  DROP COLUMN last_order_on;

-- Assignee: a staff email (they need not have signed in yet), or NULL for nobody.
ALTER TABLE crm_tasks ALTER COLUMN assigned_to DROP NOT NULL, ALTER COLUMN assigned_to DROP DEFAULT;
UPDATE crm_tasks
SET notes = notes || CASE WHEN notes = '' THEN '' ELSE E'\n' END || 'Assigned to: ' || assigned_to
WHERE trim(assigned_to) <> '' AND lower(trim(assigned_to)) NOT LIKE '%@rlpackaging.ca';
UPDATE crm_tasks
SET assigned_to = CASE WHEN lower(trim(assigned_to)) LIKE '%@rlpackaging.ca'
                       THEN lower(trim(assigned_to)) END;
ALTER TABLE crm_tasks ADD CONSTRAINT crm_tasks_assigned_to_staff
  CHECK (assigned_to IS NULL OR (assigned_to = lower(assigned_to) AND assigned_to LIKE '%@rlpackaging.ca'));
CREATE INDEX crm_tasks_assignee_idx ON crm_tasks (assigned_to) WHERE completed_at IS NULL;
