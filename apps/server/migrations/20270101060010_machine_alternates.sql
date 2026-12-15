-- A machine's kept list of alternate machines (OrderlineBOX WIPm002a): up to five, in order,
-- each with the board widths (along the deckle, sixteenths of an inch) it takes the work for.
-- Null widths are no limit. Offered beside the alternates RL One works out (same planning
-- resource or operation code); see docs/orderline-departures.md ("Sheet sizes are checked
-- against the machine").
CREATE TABLE machine_alternates (
  machine_code         text NOT NULL REFERENCES machines (code) ON DELETE CASCADE,
  position             integer NOT NULL CHECK (position BETWEEN 1 AND 5),
  alternate_code       text NOT NULL REFERENCES machines (code),
  min_width_16ths      integer CHECK (min_width_16ths > 0),
  max_width_16ths      integer CHECK (max_width_16ths > 0),
  PRIMARY KEY (machine_code, position),
  UNIQUE (machine_code, alternate_code),
  CHECK (alternate_code <> machine_code),
  CHECK (min_width_16ths IS NULL OR max_width_16ths IS NULL OR min_width_16ths <= max_width_16ths)
);

-- Put the new table in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
