-- A blank gap printed above an invoice line, to set the charges apart from the goods.
-- Layout only: it never changes values, the accounting export or credit notes.
ALTER TABLE invoice_lines ADD COLUMN space_before boolean NOT NULL DEFAULT false;

-- Invoices not issued yet print with the gap a new invoice gets: before its first charge,
-- when it has goods above it.
UPDATE invoice_lines l
SET space_before = true
FROM invoices i
WHERE i.id = l.invoice_id
  AND i.status = 'pending'
  AND l.is_charge
  AND EXISTS (SELECT 1 FROM invoice_lines g
              WHERE g.invoice_id = l.invoice_id AND NOT g.is_charge AND g.line_no < l.line_no)
  AND NOT EXISTS (SELECT 1 FROM invoice_lines c
                  WHERE c.invoice_id = l.invoice_id AND c.is_charge AND c.line_no < l.line_no);
