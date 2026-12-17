-- Which sales rep a member of staff is, so the order book and dashboard can show them their
-- own orders: those whose customer has this rep (`customers.rep_code`). Set by an admin in
-- Setup › Users; null for staff who aren't reps.
ALTER TABLE staff_preferences
  ADD COLUMN rep_code text,
  ADD COLUMN rep_k text GENERATED ALWAYS AS ('rep') STORED,
  ADD FOREIGN KEY (rep_k, rep_code) REFERENCES reference_codes (kind, code);

-- The order book filters by the customer's rep.
CREATE INDEX IF NOT EXISTS customers_rep_code_idx ON customers (rep_code);
