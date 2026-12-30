-- A customer or supplier return keyed by mistake is cancelled (docs/departures.md, "A return
-- keyed by mistake is cancelled"): its stock movements are reversed and it stays on record,
-- counting for nothing.
ALTER TABLE customer_returns
  ADD COLUMN cancelled_at   timestamptz,
  ADD COLUMN cancelled_by   text REFERENCES auth_user (id),
  ADD COLUMN cancel_reason  text NOT NULL DEFAULT '';
ALTER TABLE supplier_returns
  ADD COLUMN cancelled_at   timestamptz,
  ADD COLUMN cancelled_by   text REFERENCES auth_user (id),
  ADD COLUMN cancel_reason  text NOT NULL DEFAULT '';

-- Which return asked the supplier for credit. Until now only its note said so
-- ("Return 12: wrong colour").
ALTER TABLE purchase_follow_ups
  ADD COLUMN supplier_return_id integer REFERENCES supplier_returns (id);
CREATE INDEX purchase_follow_ups_return_idx ON purchase_follow_ups (supplier_return_id)
  WHERE supplier_return_id IS NOT NULL;
UPDATE purchase_follow_ups f SET supplier_return_id = r.id
FROM supplier_returns r
WHERE f.reason = 'returned' AND f.grn_line_id = r.grn_line_id
  AND f.note LIKE 'Return ' || r.id || ': %';
