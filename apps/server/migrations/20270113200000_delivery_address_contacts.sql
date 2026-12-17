-- Each delivery address can have its own person: who to ask for there, and their email. The
-- phone beside them is the address's existing one.
ALTER TABLE delivery_addresses
  ADD COLUMN contact_name  text NOT NULL DEFAULT '',
  ADD COLUMN contact_email text NOT NULL DEFAULT '';
