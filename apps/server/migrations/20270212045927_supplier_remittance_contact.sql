-- Who at a supplier is told when we pay them, which is often not the main contact. No contact is
-- marked to begin with; staff tick it on the supplier's page.
ALTER TABLE supplier_contacts
  ADD COLUMN is_remittance boolean NOT NULL DEFAULT false;
