-- An issued invoice keeps the account's details as they were when it was issued: who it is
-- billed to, where the goods went, the payment terms (which give its due date) and the
-- customer's tax number. Until then they are read from the account, so all are null.
-- It keeps the customer's rep too, so moving an account to another rep leaves its past sales be.
ALTER TABLE invoices
  ADD COLUMN bill_to jsonb,
  -- Null on an issued invoice too when the goods went to the billing address.
  ADD COLUMN ship_to jsonb,
  ADD COLUMN payment_terms text,
  ADD COLUMN customer_tax_number text,
  ADD COLUMN rep_code text,
  ADD COLUMN rep_k text GENERATED ALWAYS AS ('rep') STORED,
  ADD FOREIGN KEY (rep_k, rep_code) REFERENCES reference_codes (kind, code);

-- Whatever issues an invoice (Issue, the old system's import, the demo data) keeps the details
-- with it. Clearing `bill_to` on an issued one takes them from the account again (Amend), all but
-- the rep, which stays. A credit note has the rep of the invoice it credits.
CREATE FUNCTION keep_invoice_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT
    jsonb_build_object('name', c.name, 'lines', c.address_lines, 'city', c.city,
                       'region', c.region, 'postcode', c.postcode, 'country', c.country,
                       'phone', c.phone),
    CASE WHEN a.id IS NOT NULL THEN
      jsonb_build_object('name', coalesce(nullif(a.name, ''), c.name), 'lines', a.address_lines,
                         'city', a.city, 'region', a.region, 'postcode', a.postcode,
                         'country', a.country, 'phone', a.phone)
    END,
    c.payment_terms, c.tax_number
  INTO NEW.bill_to, NEW.ship_to, NEW.payment_terms, NEW.customer_tax_number
  FROM customers c
  LEFT JOIN delivery_addresses a ON a.id = NEW.delivery_address_id
  WHERE c.code = NEW.customer_code;
  IF TG_OP = 'INSERT' OR OLD.bill_to IS NULL THEN
    SELECT CASE WHEN credited.bill_to IS NULL THEN c.rep_code ELSE credited.rep_code END
    INTO NEW.rep_code
    FROM customers c
    LEFT JOIN invoices credited ON credited.id = NEW.credited_invoice_id
    WHERE c.code = NEW.customer_code;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER keep_invoice_account BEFORE INSERT OR UPDATE ON invoices FOR EACH ROW
  WHEN (NEW.bill_to IS NULL
        AND (NEW.status IN ('issued', 'posted') OR NEW.issued_at IS NOT NULL))
  EXECUTE FUNCTION keep_invoice_account();

-- Invoices already issued keep what they show today, and the customer's rep of today: nothing
-- older is on file.
UPDATE invoices SET bill_to = NULL
WHERE status IN ('issued', 'posted') OR issued_at IS NOT NULL;

-- A line put on a pending invoice by hand: it can be taken off again until it is issued, unlike
-- a line a shipment, an order or a manual invoice raised.
ALTER TABLE invoice_lines ADD COLUMN added_by_hand boolean NOT NULL DEFAULT false;
