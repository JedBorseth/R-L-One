-- A supplier's step before the job is cut is ordered in sheets, not pieces: the PO line keeps
-- that, so its quantity prints and reads as sheets ("63 sheets") whatever unit it is priced in.
ALTER TABLE purchase_order_lines
  ADD COLUMN in_sheets boolean NOT NULL DEFAULT false;
