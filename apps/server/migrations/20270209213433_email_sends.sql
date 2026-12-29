-- Every email RL One sends itself, from orders@rlpackaging.ca (docs/email.md), and every
-- attempt that did not go out: who pressed send, when, about which document, to whom, the
-- subject and body, and what happened. New table; no existing rows change.
--
-- document_type/document_id name the record the email is about (a quote's quotes.id today;
-- order acknowledgements and supplier quote requests later), so there is no foreign key.
-- send_id links a quote email that went out to the quote_sends row it recorded.
CREATE TABLE email_sends (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_type  text NOT NULL,
  document_id    integer NOT NULL,
  send_id        integer REFERENCES quote_sends (id) ON DELETE SET NULL,
  from_address   text NOT NULL,
  -- Who it was addressed to.
  recipients     text[] NOT NULL DEFAULT '{}',
  -- Addressed but not sent to: staging emails only @rlpackaging.ca addresses.
  withheld       text[] NOT NULL DEFAULT '{}',
  subject        text NOT NULL,
  body           text NOT NULL DEFAULT '',
  -- sent: Microsoft accepted it; logged: nothing went out (email isn't set up on this site, or
  -- staging held back every recipient); failed: Microsoft refused it or couldn't be reached.
  outcome        text NOT NULL CHECK (outcome IN ('sent', 'logged', 'failed')),
  -- Why it was logged only or failed; empty when sent to everyone.
  detail         text NOT NULL DEFAULT '',
  sent_at        timestamptz NOT NULL DEFAULT now(),
  sent_by        text REFERENCES auth_user (id) ON DELETE SET NULL
);

CREATE INDEX email_sends_document ON email_sends (document_type, document_id);

SELECT track_live_changes();
