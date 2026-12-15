-- The accounting calendar (UTLm009 / UTLm009a), period end (SOPs010) and the period each
-- issued invoice belongs to (PCKe013 'Only Update Where Period Matches').
--
-- An account year is numbered as OrderlineBOX numbers it (2627 = the year 2026-27) and split
-- into up to 13 periods, either by weeks (4-4-5 and the like, as OrderlineBOX does) or by
-- calendar months. Each period is stored with its first and last day.

CREATE TABLE accounting_years (
  year_no integer PRIMARY KEY CHECK (year_no BETWEEN 1000 AND 9999),
  structure text NOT NULL CHECK (structure IN ('weeks', 'months')),
  begins_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on > begins_on),
  -- OrderlineBOX 'Calendar Year/Week Number For Week 1': informational, null for months.
  week1_year integer,
  week1_no integer CHECK (week1_no BETWEEN 1 AND 53),
  created_by text REFERENCES auth_user (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text REFERENCES auth_user (id),
  updated_at timestamptz
);

CREATE TABLE accounting_periods (
  year_no integer NOT NULL REFERENCES accounting_years (year_no) ON DELETE CASCADE,
  period_no integer NOT NULL CHECK (period_no BETWEEN 1 AND 13),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  -- Weeks in the period (week structure); null for calendar months.
  weeks integer CHECK (weeks BETWEEN 1 AND 53),
  PRIMARY KEY (year_no, period_no)
);
CREATE INDEX accounting_periods_dates ON accounting_periods (starts_on, ends_on);

-- The current open period: every period before it is closed. One row, made with the first
-- account year and moved on by period end.
CREATE TABLE accounting_current_period (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  year_no integer NOT NULL,
  period_no integer NOT NULL,
  FOREIGN KEY (year_no, period_no) REFERENCES accounting_periods (year_no, period_no)
);

-- Each period end: who closed which period, when, and what was still unposted in it.
CREATE TABLE accounting_period_closes (
  id serial PRIMARY KEY,
  year_no integer NOT NULL,
  period_no integer NOT NULL,
  closed_by text REFERENCES auth_user (id),
  closed_at timestamptz NOT NULL DEFAULT now(),
  unposted_count integer NOT NULL DEFAULT 0,
  FOREIGN KEY (year_no, period_no) REFERENCES accounting_periods (year_no, period_no),
  UNIQUE (year_no, period_no)
);

-- The period an invoice or credit note was issued in; null before a calendar existed.
ALTER TABLE invoices
  ADD COLUMN period_year_no integer,
  ADD COLUMN period_no integer,
  ADD CONSTRAINT invoices_period_fk FOREIGN KEY (period_year_no, period_no)
    REFERENCES accounting_periods (year_no, period_no);
CREATE INDEX invoices_period ON invoices (period_year_no, period_no) WHERE period_no IS NOT NULL;

-- Amendments to issued invoices (PCKs025), one row per changed value, with the reason.
CREATE TABLE invoice_amendments (
  id serial PRIMARY KEY,
  invoice_id integer NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  -- Null for a header field (customer PO, date, narrative).
  invoice_line_id integer REFERENCES invoice_lines (id) ON DELETE CASCADE,
  field text NOT NULL,
  old_value text NOT NULL,
  new_value text NOT NULL,
  reason text NOT NULL CHECK (reason <> ''),
  amended_by text REFERENCES auth_user (id),
  amended_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invoice_amendments_invoice ON invoice_amendments (invoice_id, amended_at);

-- Credit-check overrides (PCKs017): lets one order or one despatch through for a customer on
-- stop. Used once: the order or BOL it let through is recorded with it.
CREATE TABLE credit_overrides (
  id serial PRIMARY KEY,
  customer_code text NOT NULL REFERENCES customers (code) ON UPDATE CASCADE,
  kind text NOT NULL CHECK (kind IN ('order', 'despatch')),
  reason text NOT NULL CHECK (reason <> ''),
  created_by text REFERENCES auth_user (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  used_by text REFERENCES auth_user (id),
  -- The sales order or BOL it let through.
  used_ref integer,
  cancelled_at timestamptz,
  cancelled_by text REFERENCES auth_user (id)
);
CREATE INDEX credit_overrides_open ON credit_overrides (customer_code, kind)
  WHERE cancelled_at IS NULL;

SELECT track_live_changes();
