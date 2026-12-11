-- Where imported rows came from, so the OrderlineBOX import (`pnpm import:orderline`) can run
-- again on the same or a newer snapshot without duplicating anything.
--
-- Documents and accounts keep their OrderlineBOX numbers and codes, but contacts, pallets,
-- receipt and despatch lines, CRM tasks and the like have only a generated id here. Each
-- imported row is recorded once per (entity, OrderlineBOX key), with the id it got. A row
-- with a natural key is recorded too, which tells an imported customer or order apart from
-- one created in RL One with the same code or number: the import never overwrites those.
-- See docs/orderline-migration.md.

CREATE TABLE orderline_import_keys (
  entity       text NOT NULL,
  source_key   text NOT NULL,
  target_id    integer NOT NULL,
  imported_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity, source_key)
);
