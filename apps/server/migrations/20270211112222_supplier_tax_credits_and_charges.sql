-- Supplier tax and credit notes, charges on purchase orders and jobs, coded order charges, and
-- the stock accounts of items (docs/finance.md; docs/departures.md, "Supplier invoices are
-- matched in RL One").
--
-- Existing rows: every supplier invoice is an invoice with no tax, every PO and order charge
-- stays as it was, and no item or style has a stock account until accounting gives it one.

-- A supplier's credit note is kept as an invoice whose lines and tax are below zero, so every
-- total takes it off by itself. It may name the invoice it corrects.
ALTER TABLE purchase_invoices
  ADD COLUMN type text NOT NULL DEFAULT 'invoice' CHECK (type IN ('invoice', 'credit_note')),
  ADD COLUMN credited_invoice_id integer REFERENCES purchase_invoices (id) ON DELETE SET NULL,
  ADD CHECK (credited_invoice_id IS NULL OR type = 'credit_note');

-- The tax on a supplier's invoice, as the supplier printed it: one amount for each tax code.
CREATE TABLE purchase_invoice_taxes (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id  integer NOT NULL REFERENCES purchase_invoices (id) ON DELETE CASCADE,
  tax_code    text NOT NULL,
  tax_code_k  text GENERATED ALWAYS AS ('tax_code') STORED,
  tax_value   numeric(14, 2) NOT NULL,
  UNIQUE (invoice_id, tax_code),
  FOREIGN KEY (tax_code_k, tax_code) REFERENCES reference_codes (kind, code)
);

-- What a supplier charges on a purchase order beside its lines: a tariff, freight, ink, a
-- setup, pallets. In the PO's currency. It is on the PO's total and its print, and is billed
-- once, by the supplier invoice line that names it.
CREATE TABLE purchase_order_charges (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_no          integer NOT NULL REFERENCES purchase_orders (po_no) ON DELETE CASCADE,
  -- The supplier charge it was picked as (Setup > Codes); null when typed.
  charge_type    text,
  charge_type_k  text GENERATED ALWAYS AS ('supplier_charge') STORED,
  description    text NOT NULL CHECK (btrim(description) <> ''),
  value          numeric(14, 2) NOT NULL,
  -- The expense account its invoice line starts with.
  nominal        text NOT NULL DEFAULT '',
  created_by     text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (charge_type_k, charge_type) REFERENCES reference_codes (kind, code)
);
CREATE INDEX purchase_order_charges_po_idx ON purchase_order_charges (po_no);

-- What a charge on a supplier invoice is for: a purchase order (duty or brokerage on its goods,
-- whoever bills it), or one job. A charge billed from a PO names that PO's charge too. A line of
-- a credit note may name the follow-up it settles.
ALTER TABLE purchase_invoice_lines
  ADD COLUMN po_charge_id integer REFERENCES purchase_order_charges (id),
  ADD COLUMN charge_po_no integer REFERENCES purchase_orders (po_no),
  ADD COLUMN charge_wo_no integer REFERENCES works_orders (wo_no),
  ADD COLUMN follow_up_id integer REFERENCES purchase_follow_ups (id) ON DELETE SET NULL,
  ADD CHECK (grn_line_id IS NULL
             OR (po_charge_id IS NULL AND charge_po_no IS NULL AND charge_wo_no IS NULL)),
  ADD CHECK (charge_po_no IS NULL OR charge_wo_no IS NULL);
CREATE UNIQUE INDEX purchase_invoice_lines_po_charge_idx ON purchase_invoice_lines (po_charge_id)
  WHERE po_charge_id IS NOT NULL;
CREATE INDEX purchase_invoice_lines_charge_po_idx ON purchase_invoice_lines (charge_po_no)
  WHERE charge_po_no IS NOT NULL;
CREATE INDEX purchase_invoice_lines_charge_wo_idx ON purchase_invoice_lines (charge_wo_no)
  WHERE charge_wo_no IS NOT NULL;

-- A purchase order line's value in the PO's currency: per MSF for board, per ton of 2,000 lb for
-- rolls, else per its unit, less its discount. The rule of `purchaseValueSql`.
CREATE FUNCTION purchase_line_value(l purchase_order_lines) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT round(
    (CASE WHEN l.price_basis = 'per_msf' THEN l.quantity * l.sheet_ft2 / 1000 * l.price
          WHEN l.price_basis = 'per_ton' THEN l.quantity / 2000 * l.price
          ELSE priced_value(l.quantity, l.price, l.unit_code) END)
    * (1 - l.discount_pct / 100), 2)
$$;

-- Canadian dollars per one unit of a supplier invoice's currency: the rate of a PO it bills or
-- its charges name, else the Bank of Canada's for the invoice date (US dollars). Null when
-- there is neither.
CREATE FUNCTION supplier_invoice_rate(invoice integer) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN pi.currency_code = 'CAD' THEN 1 ELSE coalesce(
    (SELECT max(po.exchange_rate)
     FROM purchase_invoice_lines il
     LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
     LEFT JOIN purchase_order_lines l ON l.id = gl.po_line_id
     JOIN purchase_orders po ON po.po_no = coalesce(l.po_no, il.charge_po_no)
     WHERE il.invoice_id = pi.id AND po.currency_code = pi.currency_code),
    (SELECT f.rate FROM fx_rates f
     WHERE pi.currency_code = 'USD' AND f.rate_date <= pi.invoice_date
       AND f.rate_date > pi.invoice_date - 8
     ORDER BY f.rate_date DESC LIMIT 1)) END
  FROM purchase_invoices pi WHERE pi.id = invoice
$$;

-- What charges add to each job, in Canadian dollars: a supplier invoice's charge that names the
-- job; the job's share, by value, of one that names a PO buying for it; and its share of a
-- charge on such a PO that is not billed yet, once some of the PO has come in. A credit for goods
-- sent back or damaged (one that settles a follow-up) is no charge: the receipt counts those.
CREATE VIEW job_landed_costs AS
  SELECT il.charge_wo_no AS wo_no, NULL::integer AS po_no,
         il.value * supplier_invoice_rate(il.invoice_id) AS value
  FROM purchase_invoice_lines il
  WHERE il.charge_wo_no IS NOT NULL AND il.follow_up_id IS NULL
  UNION ALL
  SELECT l.works_order_no, l.po_no,
         il.value * supplier_invoice_rate(il.invoice_id) * purchase_line_value(l)
         / nullif((SELECT sum(purchase_line_value(o)) FROM purchase_order_lines o
                   WHERE o.po_no = l.po_no AND o.status <> 'cancelled'), 0)
  FROM purchase_order_lines l
  JOIN purchase_invoice_lines il ON il.charge_po_no = l.po_no AND il.follow_up_id IS NULL
  WHERE l.works_order_no IS NOT NULL AND l.status <> 'cancelled'
  UNION ALL
  SELECT l.works_order_no, l.po_no,
         c.value * coalesce(po.exchange_rate, 1) * purchase_line_value(l)
         / nullif((SELECT sum(purchase_line_value(o)) FROM purchase_order_lines o
                   WHERE o.po_no = l.po_no AND o.status <> 'cancelled'), 0)
  FROM purchase_order_lines l
  JOIN purchase_orders po ON po.po_no = l.po_no
  JOIN purchase_order_charges c ON c.po_no = l.po_no
  WHERE l.works_order_no IS NOT NULL AND l.status <> 'cancelled'
    AND NOT EXISTS (SELECT 1 FROM purchase_invoice_lines b WHERE b.po_charge_id = c.id)
    AND EXISTS (SELECT 1 FROM purchase_order_lines r
                WHERE r.po_no = l.po_no AND r.received_qty > 0);

-- An order's charge may be one of the charge items (Setup > Codes), whose income account its
-- invoice line goes to. The description stays free text.
ALTER TABLE sales_order_charges
  ADD COLUMN charge_type   text,
  ADD COLUMN charge_type_k text GENERATED ALWAYS AS ('charge_type') STORED,
  ADD FOREIGN KEY (charge_type_k, charge_type) REFERENCES reference_codes (kind, code);

-- The accounts of a style beside its income account: what its stock is held in (asset) and what
-- it is charged to once sold (cost). Board, rolls and other supplies have no style, so each has
-- a row of its own. Free text, as expense accounts are: the ledger is in QuickBooks.
ALTER TABLE income_account_rules
  ALTER COLUMN income_account DROP NOT NULL,
  ADD COLUMN asset_account text NOT NULL DEFAULT '',
  ADD COLUMN cost_account  text NOT NULL DEFAULT '',
  DROP CONSTRAINT income_account_rules_applies_to_check,
  ADD CONSTRAINT income_account_rules_applies_to_check CHECK (applies_to IN (
    'style', 'noStyle', 'pallets', 'orderCharge', 'freight', 'board', 'rolls', 'supplies')),
  ADD CHECK (income_account IS NOT NULL OR asset_account <> '' OR cost_account <> '');

-- An item's own accounts, over its style's: kept from the accounting system's item list when its
-- stock is loaded, or typed. An item keeps them from one version to the next, so they are on the
-- item; stock that is no item (board, rolls, supplies) has them on the part.
CREATE TABLE item_accounts (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id           integer UNIQUE REFERENCES specs (id) ON DELETE CASCADE,
  part_id           integer UNIQUE REFERENCES parts (id) ON DELETE CASCADE,
  income_account    text,
  income_account_k  text GENERATED ALWAYS AS ('income_account') STORED,
  asset_account     text NOT NULL DEFAULT '',
  cost_account      text NOT NULL DEFAULT '',
  updated_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(spec_id, part_id) = 1),
  CHECK (income_account IS NOT NULL OR asset_account <> '' OR cost_account <> ''),
  FOREIGN KEY (income_account_k, income_account) REFERENCES reference_codes (kind, code)
);

-- Every part's accounts: its own and its style's (or its kind of stock's). Null or '' = none.
CREATE VIEW part_accounts AS
  SELECT p.id AS part_id, coalesce(os.id, op.id) AS own_id,
         coalesce(os.income_account, op.income_account) AS own_income,
         coalesce(os.asset_account, op.asset_account, '') AS own_asset,
         coalesce(os.cost_account, op.cost_account, '') AS own_cost,
         ri.income_account AS rule_income,
         coalesce(rs.asset_account, '') AS rule_asset,
         coalesce(rs.cost_account, '') AS rule_cost,
         coalesce(st.style_no, '') AS style_no
  FROM parts p
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN styles st ON st.id = v.style_id
  LEFT JOIN item_accounts os ON os.spec_id = v.spec_id
  LEFT JOIN item_accounts op ON op.part_id = p.id
  LEFT JOIN income_account_rules ri
    ON ri.applies_to = CASE WHEN st.id IS NULL THEN 'noStyle' ELSE 'style' END
   AND ri.style_no = coalesce(st.style_no, '')
  LEFT JOIN income_account_rules rs
    ON rs.applies_to = CASE WHEN st.id IS NOT NULL THEN 'style'
                            WHEN p.spec_version_id IS NOT NULL THEN 'noStyle'
                            WHEN p.kind = 'board' THEN 'board'
                            WHEN p.kind = 'roll' THEN 'rolls'
                            ELSE 'supplies' END
   AND rs.style_no = coalesce(st.style_no, '');

SELECT record_history('purchase_invoice_taxes', 'purchase_invoices', 'invoice_id', 'tax_code');
SELECT record_history('purchase_order_charges', 'purchase_orders', 'po_no', 'description');
-- On the Code tables screen's History, by what they are for.
SELECT record_history('income_account_rules', NULL, NULL,
  'CASE WHEN $1->>''applies_to'' = ''style'' THEN ''style '' || ($1->>''style_no'') ELSE CASE $1->>''applies_to'' WHEN ''noStyle'' THEN ''items with no style'' WHEN ''orderCharge'' THEN ''order charges'' ELSE $1->>''applies_to'' END END');
SELECT record_history('item_accounts', NULL, NULL,
  'coalesce((SELECT item_no::text FROM specs WHERE id = ($1->>''spec_id'')::int), (SELECT part_no FROM parts WHERE id = ($1->>''part_id'')::int))');
SELECT track_live_changes();
