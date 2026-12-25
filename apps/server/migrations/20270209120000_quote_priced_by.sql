-- Whose prices a quote carries, for approval (docs/quoting.md, "Approval"): whoever last changed
-- its customer, inputs or prices. NULL is its author, so quotes already made are treated as they
-- were until someone changes one.
ALTER TABLE quotes ADD COLUMN priced_by text REFERENCES auth_user (id);
