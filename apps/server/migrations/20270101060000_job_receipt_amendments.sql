-- A finished stock receipt can be amended (OrderlineBOX's amend of a BTS booking, PCKt003):
-- the receipt and its stock move together. An amendment is its own receipt row with the change
-- in quantity, pointing at the receipt it amends, so every sum of a job's receipts nets it out
-- and the history stays append-only. See docs/orderline-departures.md ("Booking finished goods
-- to stock").
ALTER TABLE job_receipts ADD COLUMN amends_id integer REFERENCES job_receipts (id);
CREATE INDEX job_receipts_amends_idx ON job_receipts (amends_id) WHERE amends_id IS NOT NULL;
ALTER TABLE job_receipts DROP CONSTRAINT job_receipts_quantity_check;
ALTER TABLE job_receipts ADD CONSTRAINT job_receipts_quantity_check CHECK (
  (reversal_of IS NULL AND amends_id IS NULL AND quantity > 0)
  OR (reversal_of IS NOT NULL AND amends_id IS NULL AND quantity < 0)
  OR (reversal_of IS NULL AND amends_id IS NOT NULL AND quantity <> 0));
