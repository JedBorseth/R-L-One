-- Customer flags the owner uses (go-live questionnaire S7, 2026-12-14): cash account, apply
-- delivery charge, and home or export. Stored and shown only; what they change on orders,
-- despatch and invoices is still open (A14, D3).
ALTER TABLE customers
  ADD COLUMN cash_account boolean NOT NULL DEFAULT false,
  ADD COLUMN apply_delivery_charge boolean NOT NULL DEFAULT false,
  ADD COLUMN home_or_export text NOT NULL DEFAULT 'home'
    CHECK (home_or_export IN ('home', 'export'));

-- The two checks before a prospect becomes a customer at its first purchase order (S3): the
-- new customer form and the credit application, each with the date received and who
-- recorded it. Conversion warns when one is missing and records that staff overrode it.
ALTER TABLE customers
  ADD COLUMN new_customer_form_on date,
  ADD COLUMN new_customer_form_by text REFERENCES auth_user (id),
  ADD COLUMN credit_application_on date,
  ADD COLUMN credit_application_by text REFERENCES auth_user (id),
  ADD COLUMN converted_at timestamptz,
  ADD COLUMN converted_by text REFERENCES auth_user (id),
  ADD COLUMN converted_without_checks boolean NOT NULL DEFAULT false;

-- OrderlineBOX's contact screen (SLPm011a) has a position and a fax number.
ALTER TABLE contacts
  ADD COLUMN position text NOT NULL DEFAULT '',
  ADD COLUMN fax text NOT NULL DEFAULT '';
