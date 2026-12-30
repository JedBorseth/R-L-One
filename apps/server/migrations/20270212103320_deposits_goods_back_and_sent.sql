-- Deposits, whether credited goods came back, what was sent, and a credit's replacement
-- (docs/finance.md, "Deposits" to "Marking an invoice sent").

-- A deposit is a manual invoice billed against an order before it ships: `deposit_order_no` is
-- the order whose invoices take it off (moved to another order when some is left over;
-- `sales_order_no` stays the order it was raised on). What an invoice takes off is a line of its
-- own, less than nothing, naming the deposit's invoice.
ALTER TABLE invoices
  ADD COLUMN deposit_order_no integer REFERENCES sales_orders (order_no),
  ADD CONSTRAINT invoices_deposit_is_manual
    CHECK (deposit_order_no IS NULL OR type = 'manual_invoice');
CREATE INDEX invoices_deposit_order_idx ON invoices (deposit_order_no)
  WHERE deposit_order_no IS NOT NULL;
ALTER TABLE invoice_lines
  ADD COLUMN deposit_invoice_id integer REFERENCES invoices (id),
  ADD CONSTRAINT invoice_lines_deposit_check
    CHECK (deposit_invoice_id IS NULL OR (is_charge AND goods_value < 0));
CREATE INDEX invoice_lines_deposit_idx ON invoice_lines (deposit_invoice_id)
  WHERE deposit_invoice_id IS NOT NULL;

-- What became of the goods a credit note credits: null when it credits none, and on those
-- raised before now that did not put goods back, which never asked. It takes the place of
-- `return_goods`. A credit raised from a customer return leaves it to the return.
ALTER TABLE invoices
  ADD COLUMN goods_back text
    CHECK (goods_back IN ('not_returned', 'restocked', 'scrapped')),
  ADD CONSTRAINT invoices_goods_back_on_credits
    CHECK (goods_back IS NULL OR type = 'credit_note');
UPDATE invoices SET goods_back = 'restocked' WHERE return_goods AND type = 'credit_note';
ALTER TABLE invoices DROP COLUMN return_goods;

-- The invoice raised in place of the one a credit note credits.
ALTER TABLE invoices
  ADD COLUMN replacement_invoice_id integer REFERENCES invoices (id),
  ADD CONSTRAINT invoices_replacement_on_credits
    CHECK (replacement_invoice_id IS NULL OR type = 'credit_note');
CREATE INDEX invoices_replacement_idx ON invoices (replacement_invoice_id)
  WHERE replacement_invoice_id IS NOT NULL;

-- Each time an invoice or credit note went to its customer: marked by hand, or written by
-- whatever sends it.
CREATE TABLE invoice_sends (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id      integer NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  sent_at         timestamptz NOT NULL DEFAULT now(),
  sent_by         text REFERENCES auth_user (id) ON DELETE SET NULL,
  method          text NOT NULL CHECK (method IN ('email', 'post', 'portal', 'other')),
  sent_to         text NOT NULL DEFAULT '',
  with_signed_bol boolean NOT NULL DEFAULT false,
  -- Marked through an AI (docs/change-history.md, "Tables with their own log").
  via_ai          boolean NOT NULL
                  DEFAULT coalesce(current_setting('rlone.via_ai', true), '') = 'on'
);
CREATE INDEX invoice_sends_invoice_idx ON invoice_sends (invoice_id);

-- Invoices already emailed from RL One count as sent. Their file's name says when signed BOLs
-- went with them.
INSERT INTO invoice_sends (invoice_id, sent_at, sent_by, method, sent_to, with_signed_bol, via_ai)
SELECT i.id, es.sent_at, es.sent_by, 'email',
       array_to_string(ARRAY(SELECT r FROM unnest(es.recipients) r
                             WHERE r <> ALL (es.withheld)), ', '),
       array_to_string(es.attachments, ' ') LIKE '% with signed BOL%', false
FROM email_sends es JOIN invoices i ON i.invoice_no = es.document_id
WHERE es.document_type = 'invoice' AND es.outcome = 'sent'
ORDER BY es.id;

-- Deposits get an account of their own on Setup > Codes > Income accounts: customer deposits are
-- owed, not earned, until the goods ship. No row yet, so they go to the default account.
ALTER TABLE income_account_rules
  DROP CONSTRAINT income_account_rules_applies_to_check,
  ADD CONSTRAINT income_account_rules_applies_to_check CHECK (applies_to IN (
    'style', 'noStyle', 'pallets', 'orderCharge', 'freight', 'deposits', 'board', 'rolls',
    'supplies'));

SELECT track_live_changes();
