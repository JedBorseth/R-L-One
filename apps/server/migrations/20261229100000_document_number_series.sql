-- Document numbers as RL Packaging uses them (docs/orderline-departures.md, "Number ranges",
-- "Job numbers" and "BOLs and invoices are numbered apart"). Documents already numbered keep
-- their numbers.

-- Every job takes the next number of one series, 10001 on: an order line's job, a kit
-- component's and a stock job alike. It stops below the order-based job numbers brought over
-- from OrderlineBOX (300052, 30005202).
INSERT INTO number_sequences (name, next_value, max_value)
SELECT 'job',
       greatest(10001, coalesce((SELECT max(wo_no) + 1 FROM works_orders WHERE wo_no < 300000), 0)),
       299999;
DELETE FROM number_sequences WHERE name = 'stock_job';

-- Every purchase takes the next number of one series, whatever it buys. It carries on from
-- the highest number in use (board POs, 70000 on, were the highest range).
UPDATE number_sequences
SET name = 'purchase',
    next_value = greatest(next_value, coalesce((SELECT max(po_no) + 1 FROM purchase_orders), 0))
WHERE name = 'po_board';
DELETE FROM number_sequences WHERE name IN ('po_bought_in', 'po_sundry');

-- A BOL and the invoice it raises no longer share a number. Invoices carry on the shared
-- series, now up to 599999; BOLs start their own at 600001, so the two are never confused.
UPDATE number_sequences SET name = 'invoice', max_value = 599999 WHERE name = 'despatch';
INSERT INTO number_sequences (name, next_value, max_value)
SELECT 'bol',
       greatest(600001, coalesce((SELECT max(despatch_no) + 1 FROM despatch_notes), 0)),
       699999;
