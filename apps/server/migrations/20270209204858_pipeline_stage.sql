-- Where a prospect stands in the sales pipeline (docs/departures.md, "Pipeline stage"), and
-- where the Notion CRM import (`pnpm import:notion`) records what it has loaded.
--
-- The old system has no pipeline: sales kept it in a Notion database, which the import brings
-- across. The stage is free of the account type: a prospect usually has one, and converting a
-- prospect to a customer clears it (RL One's CustomerRepo.convertProspect).

ALTER TABLE customers
  ADD COLUMN pipeline_stage text
    CHECK (pipeline_stage IN ('lead', 'qualified', 'quoted', 'follow_up', 'not_a_fit', 'lost'));
CREATE INDEX customers_pipeline_stage_idx ON customers (pipeline_stage)
  WHERE pipeline_stage IS NOT NULL;

-- One row per Notion record the import has loaded, so it can run again without adding
-- anything twice. `entity` says what the source row became: an account (`customer_code`), or a
-- contact, logged contact or CRM task (`target_id`). An account the import matched to one that
-- was already in RL One is recorded too, so a later run adds to the same account.
CREATE TABLE notion_import_keys (
  entity         text NOT NULL,
  source_key     text NOT NULL,
  customer_code  text NOT NULL REFERENCES customers (code) ON UPDATE CASCADE ON DELETE CASCADE,
  target_id      integer,
  imported_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity, source_key)
);
CREATE INDEX notion_import_keys_customer_idx ON notion_import_keys (customer_code);

SELECT track_live_changes();
