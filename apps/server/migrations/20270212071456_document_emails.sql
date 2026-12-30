-- Staff email invoices, credit notes, order acknowledgements, purchase orders, "ready for pickup"
-- notices, supplier quote requests and price increase letters from RL One (docs/email.md,
-- "Documents staff email"). Existing contacts are marked for nothing, and existing emails keep an
-- empty copy list, reply address and file list.

-- Who gets which document by email. Unmarked, a document goes where docs/email.md says.
ALTER TABLE contacts
  ADD COLUMN gets_invoices boolean NOT NULL DEFAULT false,
  ADD COLUMN gets_acknowledgements boolean NOT NULL DEFAULT false,
  ADD COLUMN gets_pickup_notices boolean NOT NULL DEFAULT false,
  ADD COLUMN gets_price_letters boolean NOT NULL DEFAULT false;
ALTER TABLE supplier_contacts
  ADD COLUMN gets_purchase_orders boolean NOT NULL DEFAULT false,
  ADD COLUMN gets_quote_requests boolean NOT NULL DEFAULT false;

ALTER TABLE email_sends
  -- Who was copied: the member of staff who pressed send.
  ADD COLUMN cc text[] NOT NULL DEFAULT '{}',
  -- Where replies go; empty when to orders@.
  ADD COLUMN reply_to text NOT NULL DEFAULT '',
  -- The names of the files that went with it.
  ADD COLUMN attachments text[] NOT NULL DEFAULT '{}',
  -- Whose letter it is, for a price increase; empty for a document of one account.
  ADD COLUMN customer_code text NOT NULL DEFAULT '';

-- Files too big to attach: the email has a link to each instead (docs/email.md, "Too big to
-- attach"). Only the SHA-256 of the link's token is kept, as for order-status links.
CREATE TABLE email_links (
  token_hash    text PRIMARY KEY CHECK (length(token_hash) = 64),
  email_send_id integer NOT NULL REFERENCES email_sends (id) ON DELETE CASCADE,
  file_name     text NOT NULL,
  content_type  text NOT NULL,
  -- The file in storage: the PDF's own copy, or the PO's file. In the row where there is none.
  storage_key   text,
  content       bytea,
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((storage_key IS NULL) <> (content IS NULL))
);
CREATE INDEX email_links_email_send_idx ON email_links (email_send_id);

SELECT track_live_changes();
