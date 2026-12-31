-- A closed month's figures never change (docs/finance.md, "A closed period stays as it closed").

-- The first day of the open accounting period: every day before it is in a closed one. Null with
-- no calendar.
CREATE FUNCTION open_period_start() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT p.starts_on FROM accounting_current_period c
  JOIN accounting_periods p ON p.year_no = c.year_no AND p.period_no = c.period_no
$$;

-- An Admin can open the last closed period again, so one period may close more than once.
ALTER TABLE accounting_period_closes DROP CONSTRAINT accounting_period_closes_year_no_period_no_key;
CREATE INDEX accounting_period_closes_period ON accounting_period_closes (year_no, period_no);
CREATE TABLE accounting_period_reopens (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  year_no integer NOT NULL,
  period_no integer NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  reopened_by text REFERENCES auth_user (id),
  reopened_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (year_no, period_no) REFERENCES accounting_periods (year_no, period_no)
);
CREATE INDEX accounting_period_reopens_period ON accounting_period_reopens (year_no, period_no);

-- Invoices issued before the calendar was made have no period, so no month end counted them.
UPDATE invoices i SET period_year_no = p.year_no, period_no = p.period_no
FROM accounting_periods p
WHERE i.period_no IS NULL AND i.status IN ('issued', 'posted')
  AND i.invoice_date BETWEEN p.starts_on AND p.ends_on;

-- The day a supplier's invoice or credit counts on in the reports. It is the supplier's own date,
-- which stays on it, unless that is in a closed period: then the first day of the open one. One
-- already counted in a period since closed stays there, whatever is corrected on it.
ALTER TABLE purchase_invoices ADD COLUMN accounting_date date;
UPDATE purchase_invoices SET accounting_date = invoice_date;
ALTER TABLE purchase_invoices ALTER COLUMN accounting_date SET NOT NULL;
CREATE INDEX purchase_invoices_accounting_date ON purchase_invoices (accounting_date);
CREATE FUNCTION date_supplier_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.accounting_date >= coalesce(open_period_start(), '-infinity') THEN
    NEW.accounting_date := greatest(NEW.invoice_date, open_period_start());
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER date_supplier_invoice_new BEFORE INSERT ON purchase_invoices FOR EACH ROW
  EXECUTE FUNCTION date_supplier_invoice();
CREATE TRIGGER date_supplier_invoice_moved BEFORE UPDATE OF invoice_date ON purchase_invoices
  FOR EACH ROW WHEN (OLD.invoice_date IS DISTINCT FROM NEW.invoice_date)
  EXECUTE FUNCTION date_supplier_invoice();

-- A payment that lets its order ship though less was paid than asked, with who and why in the
-- note. Every payment recorded so far let its order ship.
ALTER TABLE order_payments ADD COLUMN releases boolean NOT NULL DEFAULT false;
UPDATE order_payments SET releases = true;
ALTER TABLE order_payments DROP CONSTRAINT order_payments_check;
ALTER TABLE order_payments ADD CONSTRAINT order_payments_release_says_why
  CHECK (amount > 0 OR (releases AND note <> ''));

-- Whether the customer of an order pays for it before it ships: a pro forma account's every
-- order, or one of its first few (`prepay_orders`). Cancelled orders don't count towards them.
CREATE FUNCTION order_prepays(for_order integer, for_customer text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM customers pc
    WHERE pc.code = $2 AND pc.credit_status = 'pro_forma'
      AND (pc.prepay_orders IS NULL
           OR (SELECT count(*) FROM sales_orders po
               WHERE po.customer_code = pc.code AND po.status <> 'cancelled'
                 AND po.order_no < $1) < pc.prepay_orders))
$$;

-- What the customer was asked to pay before an order ships, tax included, in its currency: its
-- deposits and what was billed ahead on it, less what was credited of them; with neither, all of
-- the order.
CREATE FUNCTION order_payment_asked(for_order integer) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT sum(i.total - coalesce((SELECT sum(cn.total) FROM invoices cn
                                    WHERE cn.credited_invoice_id = i.id
                                      AND cn.status <> 'void'), 0))
     FROM invoices i
     WHERE i.type = 'manual_invoice' AND i.status <> 'void'
       AND (i.deposit_order_no = $1
            OR (i.deposit_order_no IS NULL
                AND EXISTS (SELECT 1 FROM invoice_lines il
                            JOIN sales_order_lines bl ON bl.id = il.sales_order_line_id
                            WHERE il.invoice_id = i.id AND il.bills_ahead AND bl.order_no = $1)))
     -- Credited in full, nothing is asked on them any more.
     HAVING sum(i.total - coalesce((SELECT sum(cn.total) FROM invoices cn
                                    WHERE cn.credited_invoice_id = i.id
                                      AND cn.status <> 'void'), 0)) > 0),
    (SELECT round(worth.goods * (1 + coalesce((
              SELECT (tc.attributes->>'ratePct')::numeric FROM reference_codes tc
              WHERE tc.kind = 'tax_code'
                AND tc.code = ship_to_tax_code(so.customer_code, so.delivery_address_id)
            ), 0) / 100), 2)
     FROM sales_orders so
     CROSS JOIN LATERAL (
       SELECT coalesce((SELECT sum(round(priced_value(l.quantity, l.price, l.price_unit_code), 2))
                        FROM sales_order_lines l
                        WHERE l.order_no = so.order_no AND l.status <> 'cancelled'
                          AND l.order_type <> 'works_only'), 0)
              + coalesce((SELECT sum(ch.value) FROM sales_order_charges ch
                          WHERE ch.order_no = so.order_no AND NOT ch.recurring), 0) AS goods
     ) worth
     WHERE so.order_no = $1),
    0)
$$;

-- The terms an invoice has while the account's own stand: what is asked for before an order ships
-- (a deposit, or goods billed ahead) is due at once when the customer pays first.
CREATE FUNCTION invoice_terms(kind text, for_order integer, for_customer text, terms text)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN $1 = 'manual_invoice' AND $2 IS NOT NULL AND order_prepays($2, $3)
              THEN 'Due on receipt' ELSE $4 END
$$;

CREATE OR REPLACE FUNCTION keep_invoice_account() RETURNS trigger LANGUAGE plpgsql AS $$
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
    invoice_terms(NEW.type, coalesce(NEW.deposit_order_no, NEW.sales_order_no), c.code,
                  c.payment_terms),
    c.tax_number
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

SELECT track_change_history();
SELECT track_live_changes();
