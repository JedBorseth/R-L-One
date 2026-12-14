-- A spec's history of housekeeping: copies made from it or into it, moves to another
-- customer, archiving and restoring. Design and price changes are kept by spec versions;
-- these are the events that change which customer a spec belongs to or whether it is current.
-- OrderlineBOX keeps none of this (PCKs020, PCKs022): see docs/orderline-departures.md
-- ("Spec clean-up").

CREATE TABLE spec_events (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id             integer NOT NULL REFERENCES specs (id),
  kind                text NOT NULL
                        CHECK (kind IN ('copied_from', 'copied_to', 'moved', 'archived', 'restored')),
  occurred_at         timestamptz NOT NULL DEFAULT now(),
  -- The other spec of a copy.
  other_spec_id       integer REFERENCES specs (id),
  -- A move: the customer before and after.
  from_customer_code  text REFERENCES customers (code) ON UPDATE CASCADE,
  to_customer_code    text REFERENCES customers (code) ON UPDATE CASCADE,
  note                text NOT NULL DEFAULT '',
  created_by          text REFERENCES auth_user (id),
  CHECK (kind NOT IN ('copied_from', 'copied_to') OR other_spec_id IS NOT NULL),
  CHECK (kind <> 'moved' OR (from_customer_code IS NOT NULL AND to_customer_code IS NOT NULL))
);
CREATE INDEX spec_events_spec_idx ON spec_events (spec_id, occurred_at);
