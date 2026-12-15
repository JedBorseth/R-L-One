-- The board required date a job's order line was entered with (OrderlineBOX Batch Order Entry,
-- PCKt030 "Board Required Date"): when the job's board is wanted. Board to order proposes it as
-- the board PO's due date, and a board PO raised with the order takes it. Null: the job's first
-- planned step, else its due date, as before.
ALTER TABLE works_orders ADD COLUMN board_required_on date;
