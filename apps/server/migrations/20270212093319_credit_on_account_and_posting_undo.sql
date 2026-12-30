-- Credits and corrections accounting needs (docs/finance.md, "Credit on account" to
-- "Undoing a posting").

-- A credit note on account: for a customer rather than against an invoice in RL One (an old
-- system's invoice, a goodwill credit), so nothing checks it. The number of the old invoice it
-- is for, when there is one, is only a reference. Every credit note until now names its invoice.
ALTER TABLE invoices
  ADD COLUMN on_account boolean NOT NULL DEFAULT false,
  ADD COLUMN old_invoice_no text NOT NULL DEFAULT '';
ALTER TABLE invoices DROP CONSTRAINT invoices_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_credits_an_invoice_or_account
  CHECK (CASE WHEN type = 'credit_note' THEN on_account = (credited_invoice_id IS NULL)
              ELSE NOT on_account END);

-- When accounting was given the invoice: in a file it downloaded, or by posting it. One
-- amended or voided since has to be corrected in QuickBooks by hand. What is posted was given
-- when it was posted; files downloaded before now left no mark.
ALTER TABLE invoices ADD COLUMN exported_at timestamptz;
UPDATE invoices SET exported_at = posted_at WHERE posted_at IS NOT NULL;

-- Why a number is void, who voided it and when, for the auditor's list. Until now only the
-- narrative said so ("Void: <reason>"); who and when come from the change history.
ALTER TABLE invoices
  ADD COLUMN voided_at timestamptz,
  ADD COLUMN voided_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN void_reason text NOT NULL DEFAULT '';
UPDATE invoices i
SET void_reason = coalesce(substring(i.narrative FROM '(?:^|\n)Void: (.*)$'), ''),
    voided_at = h.at,
    voided_by = (SELECT u.id FROM auth_user u WHERE u.id = h.actor)
FROM (
  SELECT v.id, c.at, c.actor
  FROM invoices v
  LEFT JOIN LATERAL (
    SELECT ch.at, ch.actor FROM change_history ch
    WHERE ch.table_name = 'invoices' AND ch.record_id = v.id::text
      AND ch.changes #>> '{status,1}' = 'void'
    ORDER BY ch.id DESC LIMIT 1
  ) c ON true
  WHERE v.status = 'void'
) h
WHERE h.id = i.id;

-- A credit of tax alone (tax charged by mistake): no quantity and no goods. `tax_split` says
-- which taxes the line's tax is, [{"name": "PST", "value": 7}], when that is not the tax code's
-- own split: a credit of the PST alone, and any credit of the same line after it.
ALTER TABLE invoice_lines
  ADD COLUMN tax_credit boolean NOT NULL DEFAULT false,
  ADD COLUMN tax_split jsonb,
  ADD CONSTRAINT invoice_lines_tax_credit_check
    CHECK (NOT tax_credit OR (price_credit AND quantity = 0 AND goods_value = 0));

-- Posting a supplier invoice can be undone: who last did, when and why.
ALTER TABLE purchase_invoices
  ADD COLUMN unposted_at timestamptz,
  ADD COLUMN unposted_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  ADD COLUMN unposted_reason text NOT NULL DEFAULT '';
