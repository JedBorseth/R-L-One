-- The tooling register: every cutting die (OrderlineBOX forme, PCKe021) and printing plate
-- (stereo, PCKe022) with its number, where it is kept and its condition (owner, go-live
-- questionnaire Q8). Ownership, charging and tooling purchase orders are not tracked.
--
-- A spec names its die and plate by number (spec_versions.die_ref, print_ref); the register
-- matches them case-insensitively to show which specs use a tool. A retired tool stays for the
-- record and frees its number, so a remade die can carry the old number.

CREATE TABLE tooling (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('die', 'plate')),
  number          text NOT NULL CHECK (number <> '' AND number = btrim(number) AND length(number) <= 30),
  description     text NOT NULL DEFAULT '',
  die_type        text CHECK (die_type IN ('flatbed', 'rotary', 'jumbo')),
  colours         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(colours) <= 6),
  length_16ths    integer NOT NULL DEFAULT 0 CHECK (length_16ths >= 0),
  width_16ths     integer NOT NULL DEFAULT 0 CHECK (width_16ths >= 0),
  number_up       integer NOT NULL DEFAULT 0 CHECK (number_up >= 0),
  maker           text NOT NULL DEFAULT '',
  location        text NOT NULL DEFAULT '',
  condition       text NOT NULL DEFAULT 'good'
                    CHECK (condition IN ('good', 'worn', 'damaged', 'retired')),
  condition_note  text NOT NULL DEFAULT '',
  retired_on      date,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'die' OR die_type IS NULL),
  CHECK ((condition = 'retired') = (retired_on IS NOT NULL))
);

-- One tool in use per number and kind.
CREATE UNIQUE INDEX tooling_number_in_use_idx ON tooling (kind, upper(number))
  WHERE condition <> 'retired';

-- "Which specs use this tool" looks specs up by their die and plate numbers.
CREATE INDEX spec_versions_die_ref_idx ON spec_versions (upper(btrim(die_ref)))
  WHERE die_ref <> '';
CREATE INDEX spec_versions_print_ref_idx ON spec_versions (upper(btrim(print_ref)))
  WHERE print_ref <> '';
