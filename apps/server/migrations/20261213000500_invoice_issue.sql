-- Invoice states describe the business step, not the printer.
--
-- OrderlineBOX's invoice lifecycle is awaiting printing -> printed -> updated to accounts,
-- and printed invoices can still be amended. RL One: pending (raised, not yet sent) ->
-- issued (final; corrections only by credit note) -> posted (handed to accounting); void.
-- See docs/orderline-departures.md ("Invoices are issued, not printed").

ALTER TABLE invoices DROP CONSTRAINT invoices_status_check;
UPDATE invoices SET status = CASE status WHEN 'awaiting_print' THEN 'pending'
                                         WHEN 'printed' THEN 'issued'
                                         ELSE status END;
ALTER TABLE invoices
  ALTER COLUMN status SET DEFAULT 'pending',
  ADD CONSTRAINT invoices_status_check CHECK (status IN ('pending', 'issued', 'posted', 'void'));
ALTER TABLE invoices RENAME COLUMN printed_at TO issued_at;
