-- Notices from planning to the shop floor. Every machine's tablet (or the chosen ones') shows
-- a notice until it is closed there by hand; each line (a machine and those it carries, one tablet) closes it once,
-- and planning sees which have. A notice stops showing when it is withdrawn or a week old.
-- See docs/departures.md ("Shop-floor timers").

CREATE TABLE floor_notices (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message       text NOT NULL CHECK (message = btrim(message) AND message <> ''
                                     AND length(message) <= 1000),
  -- The lines (their own machines) it is for; NULL for every tablet.
  machine_codes text[] CHECK (cardinality(machine_codes) > 0),
  sent_by       text REFERENCES auth_user (id),
  sent_at       timestamptz NOT NULL DEFAULT now(),
  withdrawn_at  timestamptz,
  withdrawn_by  text REFERENCES auth_user (id)
);
CREATE INDEX floor_notices_sent_idx ON floor_notices (sent_at) WHERE withdrawn_at IS NULL;

CREATE TABLE floor_notice_reads (
  notice_id      integer NOT NULL REFERENCES floor_notices (id) ON DELETE CASCADE,
  -- The line's own machine: the tablet's.
  machine_code   text NOT NULL REFERENCES machines (code),
  read_by        text REFERENCES auth_user (id),
  operator_code  text,
  operator_k     text GENERATED ALWAYS AS ('operator') STORED,
  read_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notice_id, machine_code),
  FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code)
);

SELECT track_live_changes();
