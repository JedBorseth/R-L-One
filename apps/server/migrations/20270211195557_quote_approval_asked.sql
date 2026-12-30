-- A quote that needs no approval (an approver's own, or one under the auto-approve limit) can be
-- submitted for it all the same (docs/quoting.md, "Approval"). Set as it is submitted; it holds
-- the quote until an approver approves it or it is withdrawn. Quotes already made keep to the
-- rules alone.
ALTER TABLE quotes ADD COLUMN approval_asked boolean NOT NULL DEFAULT false;
