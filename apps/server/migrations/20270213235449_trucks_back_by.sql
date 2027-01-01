-- When trucks should be back at the plant (docs/transport.md, "Plan the day"): a trip that runs
-- past it is planned all the same, with a warning.
ALTER TABLE transport_settings
  ADD COLUMN day_ends_at text NOT NULL DEFAULT '17:00';
