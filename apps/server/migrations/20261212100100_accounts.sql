-- Customer and supplier accounts: customers (and prospects), contacts, delivery addresses,
-- CRM tasks, suppliers with contacts and order addresses.

-- Prospects are customers with account_type 'prospect'; converting one flips the type.
ALTER TABLE customers
  ADD COLUMN account_type text NOT NULL DEFAULT 'customer'
    CHECK (account_type IN ('customer', 'prospect')),
  ADD COLUMN address_lines text[] NOT NULL DEFAULT '{}' CHECK (cardinality(address_lines) <= 4),
  ADD COLUMN postcode text NOT NULL DEFAULT '',
  ADD COLUMN phone text NOT NULL DEFAULT '',
  ADD COLUMN fax text NOT NULL DEFAULT '',
  ADD COLUMN email text NOT NULL DEFAULT '',
  ADD COLUMN rep_code text,
  ADD COLUMN rep_k text GENERATED ALWAYS AS ('rep') STORED,
  ADD COLUMN sales_coordinator_code text,
  ADD COLUMN sales_coordinator_k text GENERATED ALWAYS AS ('sales_coordinator') STORED,
  ADD COLUMN area_code text,
  ADD COLUMN area_k text GENERATED ALWAYS AS ('area') STORED,
  ADD COLUMN classification_code text,
  ADD COLUMN classification_k text GENERATED ALWAYS AS ('classification') STORED,
  ADD COLUMN market_code text,
  ADD COLUMN market_k text GENERATED ALWAYS AS ('market') STORED,
  ADD COLUMN sector_code text,
  ADD COLUMN sector_k text GENERATED ALWAYS AS ('sector') STORED,
  ADD COLUMN enquiry_source_code text,
  ADD COLUMN enquiry_source_k text GENERATED ALWAYS AS ('enquiry_source') STORED,
  ADD COLUMN delivery_code text,
  ADD COLUMN delivery_k text GENERATED ALWAYS AS ('delivery_code') STORED,
  ADD COLUMN zone_code text,
  ADD COLUMN zone_k text GENERATED ALWAYS AS ('zone') STORED,
  ADD COLUMN tax_code text,
  ADD COLUMN tax_k text GENERATED ALWAYS AS ('tax_code') STORED,
  ADD COLUMN currency_code text NOT NULL DEFAULT 'CAD',
  ADD COLUMN currency_k text GENERATED ALWAYS AS ('currency') STORED,
  ADD COLUMN delivery_instructions text NOT NULL DEFAULT '',
  -- Subset of: trailer_40ft, short_vehicle, tail_lift, pallet_truck, booking_24h
  ADD COLUMN delivery_restrictions text[] NOT NULL DEFAULT '{}',
  ADD COLUMN credit_limit numeric(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN credit_status text NOT NULL DEFAULT 'clear'
    CHECK (credit_status IN ('clear', 'refer', 'limit_exceeded', 'pro_forma', 'new_or_closed', 'on_stop')),
  ADD COLUMN tax_number text NOT NULL DEFAULT '',
  ADD COLUMN email_invoices boolean NOT NULL DEFAULT false,
  ADD COLUMN payment_terms text NOT NULL DEFAULT '',
  ADD COLUMN alt_code text NOT NULL DEFAULT '',
  ADD COLUMN notes text NOT NULL DEFAULT '',
  ADD COLUMN inactive boolean NOT NULL DEFAULT false,
  -- Sales diary
  ADD COLUMN last_contact_on date,
  ADD COLUMN contacted_by text NOT NULL DEFAULT '',
  ADD COLUMN follow_up_on date,
  ADD COLUMN next_contact_on date,
  ADD COLUMN no_further_contact boolean NOT NULL DEFAULT false,
  ADD COLUMN outcome_code text,
  ADD COLUMN outcome_k text GENERATED ALWAYS AS ('outcome') STORED,
  ADD COLUMN lapsed_reason_code text,
  ADD COLUMN lapsed_reason_k text GENERATED ALWAYS AS ('lapsed_reason') STORED,
  ADD COLUMN last_quote_on date,
  ADD COLUMN last_order_on date,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD FOREIGN KEY (rep_k, rep_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (sales_coordinator_k, sales_coordinator_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (area_k, area_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (classification_k, classification_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (market_k, market_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (sector_k, sector_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (enquiry_source_k, enquiry_source_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (delivery_k, delivery_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (zone_k, zone_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (tax_k, tax_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (outcome_k, outcome_code) REFERENCES reference_codes (kind, code),
  ADD FOREIGN KEY (lapsed_reason_k, lapsed_reason_code) REFERENCES reference_codes (kind, code);

CREATE INDEX customers_name_idx ON customers (lower(name));

CREATE TABLE contacts (
  id                      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code           text NOT NULL REFERENCES customers (code),
  surname                 text NOT NULL CHECK (surname <> ''),
  forename                text NOT NULL DEFAULT '',
  salutation              text NOT NULL DEFAULT '',
  job_title               text NOT NULL DEFAULT '',
  phone                   text NOT NULL DEFAULT '',
  mobile                  text NOT NULL DEFAULT '',
  email                   text NOT NULL DEFAULT '',
  notes                   text NOT NULL DEFAULT '',
  exclude_from_mailshots  boolean NOT NULL DEFAULT false,
  created_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contacts_customer_idx ON contacts (customer_code);

-- number 0 is the account's main address; others are numbered per customer.
CREATE TABLE delivery_addresses (
  id                     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code          text NOT NULL REFERENCES customers (code),
  number                 integer NOT NULL CHECK (number >= 0),
  name                   text NOT NULL DEFAULT '',
  address_lines          text[] NOT NULL DEFAULT '{}' CHECK (cardinality(address_lines) <= 4),
  postcode               text NOT NULL DEFAULT '',
  phone                  text NOT NULL DEFAULT '',
  is_default             boolean NOT NULL DEFAULT false,
  trade_delivery         boolean NOT NULL DEFAULT false,
  delivery_restrictions  text[] NOT NULL DEFAULT '{}',
  delivery_code          text,
  delivery_k             text GENERATED ALWAYS AS ('delivery_code') STORED,
  zone_code              text,
  zone_k                 text GENERATED ALWAYS AS ('zone') STORED,
  active                 boolean NOT NULL DEFAULT true,
  UNIQUE (customer_code, number),
  FOREIGN KEY (delivery_k, delivery_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (zone_k, zone_code) REFERENCES reference_codes (kind, code)
);

-- spec_id is added with the specs table (it is created later).
CREATE TABLE crm_tasks (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code    text NOT NULL REFERENCES customers (code),
  task_type_code   text NOT NULL,
  task_type_k      text GENERATED ALWAYS AS ('crm_task_type') STORED,
  assigned_to      text NOT NULL DEFAULT '',
  due_on           date NOT NULL,
  notes            text NOT NULL DEFAULT '',
  rating_pct       integer CHECK (rating_pct BETWEEN 0 AND 100),
  created_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  completion_note  text NOT NULL DEFAULT '',
  FOREIGN KEY (task_type_k, task_type_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX crm_tasks_open_idx ON crm_tasks (due_on) WHERE completed_at IS NULL;

CREATE TABLE suppliers (
  code           text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{1,10}$'),
  name           text NOT NULL CHECK (name <> ''),
  address_lines  text[] NOT NULL DEFAULT '{}' CHECK (cardinality(address_lines) <= 6),
  postcode       text NOT NULL DEFAULT '',
  phone          text NOT NULL DEFAULT '',
  fax            text NOT NULL DEFAULT '',
  email          text NOT NULL DEFAULT '',
  po_email       text NOT NULL DEFAULT '',
  currency_code  text NOT NULL DEFAULT 'CAD',
  currency_k     text GENERATED ALWAYS AS ('currency') STORED,
  tax_code       text,
  tax_k          text GENERATED ALWAYS AS ('tax_code') STORED,
  is_outworker   boolean NOT NULL DEFAULT false,
  notes          text NOT NULL DEFAULT '',
  inactive       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (tax_k, tax_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX suppliers_name_idx ON suppliers (lower(name));

CREATE TABLE supplier_contacts (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_code  text NOT NULL REFERENCES suppliers (code),
  surname        text NOT NULL CHECK (surname <> ''),
  forename       text NOT NULL DEFAULT '',
  salutation     text NOT NULL DEFAULT '',
  job_title      text NOT NULL DEFAULT '',
  phone          text NOT NULL DEFAULT '',
  mobile         text NOT NULL DEFAULT '',
  email          text NOT NULL DEFAULT '',
  notes          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_contacts_supplier_idx ON supplier_contacts (supplier_code);

-- Where a supplier's POs are addressed or collected from.
CREATE TABLE supplier_addresses (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_code  text NOT NULL REFERENCES suppliers (code),
  number         integer NOT NULL CHECK (number > 0),
  name           text NOT NULL DEFAULT '',
  address_lines  text[] NOT NULL DEFAULT '{}' CHECK (cardinality(address_lines) <= 4),
  postcode       text NOT NULL DEFAULT '',
  phone          text NOT NULL DEFAULT '',
  active         boolean NOT NULL DEFAULT true,
  UNIQUE (supplier_code, number)
);
