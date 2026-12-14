-- Where each cutting die and print plate is kept, so the floor can find the tooling a job
-- needs: the job sheet prints it beside the die or plate reference. Keyed by the reference
-- on the spec (`spec_versions.die_ref`, `spec_versions.print_ref`), so every spec and version
-- sharing a die or plate shows the same place, and moving it is one change.
-- OrderlineBOX keeps a location (10 characters) on each spec's origination record.

CREATE TABLE tool_locations (
  kind        text NOT NULL CHECK (kind IN ('die', 'plate')),
  ref         text NOT NULL CHECK (ref <> '' AND length(ref) <= 30),
  location    text NOT NULL CHECK (location <> '' AND length(location) <= 30),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);
