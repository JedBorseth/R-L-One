-- A quote's one-line description (the engine's describe() title and board label), stored on
-- every save so the quotes list can show and search it without running the engine per row.
ALTER TABLE quotes ADD COLUMN description text NOT NULL DEFAULT '';
