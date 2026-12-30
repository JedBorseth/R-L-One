-- Accounting follow-ups: files given to accounting, charge items on invoice lines, supplier
-- returns of goods already billed, and landed cost with no exchange rate.

-- 1. Files given to accounting --------------------------------------------------------------
-- Each one noted as given (an export file, or documents marked posted) and what was in it, so
-- "changed since export" is about that file. A supplier's invoice taken off after a file had it
-- is deleted: its number and supplier stay here.
CREATE TABLE accounting_exports (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('invoices', 'supplier_invoices')),
  -- A file of the lines, or marked posted.
  reason     text NOT NULL CHECK (reason IN ('file', 'posted')),
  -- The accounting reference documents were posted with.
  reference  text NOT NULL DEFAULT '',
  made_by    text REFERENCES auth_user (id) ON DELETE SET NULL,
  made_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accounting_exports_made_at_idx ON accounting_exports (made_at DESC);

CREATE TABLE accounting_export_documents (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  export_id           integer NOT NULL REFERENCES accounting_exports (id) ON DELETE CASCADE,
  invoice_id          integer REFERENCES invoices (id) ON DELETE SET NULL,
  purchase_invoice_id integer REFERENCES purchase_invoices (id) ON DELETE SET NULL,
  -- As they were in the file.
  document_no         text NOT NULL,
  account_code        text NOT NULL,
  -- A supplier's invoice as it was in the file (`supplier_invoice_fingerprint`).
  fingerprint         text
);
CREATE INDEX accounting_export_documents_export_idx ON accounting_export_documents (export_id);
CREATE INDEX accounting_export_documents_invoice_idx ON accounting_export_documents (invoice_id);
CREATE INDEX accounting_export_documents_purchase_idx
  ON accounting_export_documents (purchase_invoice_id);

-- What accounting keys of a supplier's invoice. It is changed in place, so this is how one that
-- changed after it was given to accounting is told apart from one only opened and saved.
CREATE FUNCTION supplier_invoice_fingerprint(invoice integer) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT md5(jsonb_build_array(
    pi.type, pi.invoice_no, pi.internal_ref, pi.invoice_date, pi.due_date, pi.currency_code,
    (SELECT jsonb_agg(jsonb_build_array(il.id, il.quantity, il.value, il.description, il.nominal,
                                        il.charge_po_no, il.charge_wo_no) ORDER BY il.id)
     FROM purchase_invoice_lines il WHERE il.invoice_id = pi.id),
    (SELECT jsonb_agg(jsonb_build_array(tx.tax_code, tx.tax_value) ORDER BY tx.tax_code)
     FROM purchase_invoice_taxes tx WHERE tx.invoice_id = pi.id))::text)
  FROM purchase_invoices pi WHERE pi.id = invoice
$$;

-- When accounting was first given it, and what it was then (or when last corrected there).
-- Posted ones were given to accounting when they were posted.
ALTER TABLE purchase_invoices
  ADD COLUMN exported_at timestamptz,
  ADD COLUMN exported_fingerprint text;
UPDATE purchase_invoices
SET exported_at = posted_at, exported_fingerprint = supplier_invoice_fingerprint(id)
WHERE posted_at IS NOT NULL;

-- 2. Charge items on invoice lines ----------------------------------------------------------
-- The charge item a line was raised from, and what a line RL One adds itself is for. Lines
-- already there take their order charge's item; a BOL's freight and pallets are marked as such.
ALTER TABLE invoice_lines
  ADD COLUMN charge_type   text,
  ADD COLUMN charge_type_k text GENERATED ALWAYS AS ('charge_type') STORED,
  ADD COLUMN charge_for    text CHECK (charge_for IN ('pallets', 'freight', 'deposits')),
  ADD FOREIGN KEY (charge_type_k, charge_type) REFERENCES reference_codes (kind, code);
UPDATE invoice_lines l SET charge_type = ch.charge_type
FROM sales_order_charges ch
WHERE ch.id = l.sales_order_charge_id AND ch.charge_type IS NOT NULL;
UPDATE invoice_lines l SET charge_for = 'freight'
FROM despatch_notes d WHERE d.freight_invoice_line_id = l.id;
UPDATE invoice_lines l SET charge_for = 'pallets'
FROM invoices i
WHERE i.id = l.invoice_id AND i.despatch_no IS NOT NULL AND l.is_charge
  AND l.description = 'Pallets' AND l.sales_order_charge_id IS NULL AND NOT l.added_by_hand
  AND l.charge_for IS NULL;

-- A charge item for each kind of one-time charge a quote makes, so an order made from the quote
-- has the item, not only its words. An item whose name says what it is takes the kind; a kind
-- with none gets an item, with no income account until accounting sets one.
WITH kinds (kind, pattern) AS (VALUES
  ('plates', '\mplates?\M'), ('die', '\mdies?\M'), ('tooling', '\m(tooling|tools?)\M'),
  ('setup', '\mset[- ]?ups?\M'), ('freight', '\m(freight|delivery|shipping)\M')
), matched AS (
  SELECT DISTINCT ON (k.kind) k.kind, r.code
  FROM kinds k
  JOIN reference_codes r
    ON r.kind = 'charge_type' AND r.active AND r.description ~* k.pattern
  ORDER BY k.kind, r.sort_order, r.code
), by_code AS (
  SELECT code, jsonb_agg(kind ORDER BY kind) AS quote_charges FROM matched GROUP BY code
)
UPDATE reference_codes r
SET attributes = r.attributes || jsonb_build_object('quoteCharges', b.quote_charges),
    updated_at = now()
FROM by_code b WHERE r.kind = 'charge_type' AND r.code = b.code;

INSERT INTO reference_codes (kind, code, description, attributes)
SELECT 'charge_type', d.code, d.description,
       jsonb_build_object('quoteCharges', jsonb_build_array(d.quote_charge))
FROM (VALUES
  ('PLATE', 'Print plates', 'plates'), ('DIE', 'Cutting die', 'die'),
  ('TOOL', 'Tooling', 'tooling'), ('SETUP', 'Set-up', 'setup'), ('FREIGHT', 'Freight', 'freight')
) AS d (code, description, quote_charge)
WHERE NOT EXISTS (SELECT 1 FROM reference_codes r
                  WHERE r.kind = 'charge_type'
                    AND r.attributes -> 'quoteCharges' ? d.quote_charge)
ON CONFLICT (kind, code) DO NOTHING;

-- An item earns no commission when its name has one of the words that left its lines out until
-- now, so the figures stay as they were.
UPDATE reference_codes r
SET attributes = r.attributes || '{"noCommission": true}', updated_at = now()
FROM (
  SELECT '\m(' || string_agg(regexp_replace(word, '([^[:alnum:] ])', '\\\1', 'g'), '|')
         || ')(s|es)?\M' AS pattern
  FROM unnest(coalesce(
    (SELECT commission_excluded_words FROM system_parameters),
    ARRAY['tooling', 'tool', 'die', 'plate', 'freight', 'delivery', 'shipping', 'courier',
          'carriage', 'pallet', 'skid'])) AS word
) w
WHERE r.kind = 'charge_type' AND r.description ~* w.pattern;

-- 3. Returns of goods a supplier has billed -------------------------------------------------
-- How much of a return was on the supplier's invoices: the supplier owes a credit note for it.
-- Until now such a return was refused, so none has any.
ALTER TABLE supplier_returns
  ADD COLUMN billed_quantity numeric(12, 2) NOT NULL DEFAULT 0 CHECK (billed_quantity >= 0);

-- The invoices a return's billed goods are on, the last one matched first, and what each billed
-- them at. A later return of the same receipt line starts where the one before it stopped.
CREATE VIEW supplier_return_billing AS
  SELECT r.id AS return_id, l.invoice_id, l.invoice_no, l.nominal, o.quantity,
         round(l.value * o.quantity / l.quantity, 2) AS value
  FROM supplier_returns r
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(e.billed_quantity), 0) AS quantity FROM supplier_returns e
    WHERE e.grn_line_id = r.grn_line_id AND e.id < r.id AND e.cancelled_at IS NULL
  ) earlier
  CROSS JOIN LATERAL (
    SELECT il.invoice_id, pi.invoice_no, il.nominal, il.value, il.quantity,
           sum(il.quantity) OVER (ORDER BY il.id DESC) AS upto
    FROM purchase_invoice_lines il
    JOIN purchase_invoices pi ON pi.id = il.invoice_id
    WHERE il.grn_line_id = r.grn_line_id AND il.quantity > 0
  ) l
  CROSS JOIN LATERAL (
    SELECT least(l.upto, earlier.quantity + r.billed_quantity)
           - greatest(l.upto - l.quantity, earlier.quantity) AS quantity
  ) o
  WHERE r.billed_quantity > 0 AND r.cancelled_at IS NULL AND o.quantity > 0;

-- 4. Landed cost with no exchange rate ------------------------------------------------------
-- As it was, but a charge on a foreign-currency PO saved with no exchange rate has no value in
-- home currency: it was counted one for one.
CREATE OR REPLACE VIEW job_landed_costs AS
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
         c.value * CASE WHEN po.currency_code = 'CAD' THEN 1 ELSE po.exchange_rate END
         * purchase_line_value(l)
         / nullif((SELECT sum(purchase_line_value(o)) FROM purchase_order_lines o
                   WHERE o.po_no = l.po_no AND o.status <> 'cancelled'), 0)
  FROM purchase_order_lines l
  JOIN purchase_orders po ON po.po_no = l.po_no
  JOIN purchase_order_charges c ON c.po_no = l.po_no
  WHERE l.works_order_no IS NOT NULL AND l.status <> 'cancelled'
    AND NOT EXISTS (SELECT 1 FROM purchase_invoice_lines b WHERE b.po_charge_id = c.id)
    AND EXISTS (SELECT 1 FROM purchase_order_lines r
                WHERE r.po_no = l.po_no AND r.received_qty > 0);

SELECT track_live_changes();
