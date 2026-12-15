-- Live timers on the shop-floor tablets (go-live questionnaire P2, P3 and X3).
-- See docs/orderline-departures.md ("Shop-floor timers").

-- A setup, run or downtime timer on one machine, against one job operation. Started and
-- stopped on the machine's tablet (or put right by the office). Stopping it books its hours,
-- and a run's quantities, as an ordinary production booking (`booking_id`).
CREATE TABLE production_timers (
  id                     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_code           text NOT NULL REFERENCES machines (code),
  job_operation_id       integer NOT NULL REFERENCES job_operations (id) ON DELETE CASCADE,
  kind                   text NOT NULL CHECK (kind IN ('setup', 'run', 'down')),
  operator_code          text NOT NULL,
  operator_k             text GENERATED ALWAYS AS ('operator') STORED,
  downtime_reason_code   text,
  downtime_reason_k      text GENERATED ALWAYS AS ('downtime_reason') STORED,
  started_at             timestamptz NOT NULL DEFAULT now(),
  -- Null while the timer runs.
  stopped_at             timestamptz,
  -- The booking it became. Null while it runs, when it was discarded, and when it was too
  -- short to have anything to book.
  booking_id             integer REFERENCES production_bookings (id) ON DELETE SET NULL,
  -- Thrown away by the office: nothing was booked.
  discarded              boolean NOT NULL DEFAULT false,
  -- The key of the request that stopped it, so a retry is told it worked.
  stop_key               text,
  started_by             text REFERENCES auth_user (id),
  stopped_by             text REFERENCES auth_user (id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (stopped_at IS NULL OR stopped_at >= started_at),
  CHECK (stopped_at IS NOT NULL OR (booking_id IS NULL AND NOT discarded)),
  CHECK (downtime_reason_code IS NULL OR kind = 'down'),
  FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (downtime_reason_k, downtime_reason_code) REFERENCES reference_codes (kind, code)
);

-- One timer runs on a machine at a time.
CREATE UNIQUE INDEX production_timers_running_idx ON production_timers (machine_code)
  WHERE stopped_at IS NULL;
CREATE INDEX production_timers_operation_idx ON production_timers (job_operation_id);

-- Which operator a staff account is. Keyed by the Microsoft 365 email, so the office can link
-- someone before they first sign in. One account per operator and one operator per account.
CREATE TABLE operator_accounts (
  email          text PRIMARY KEY CHECK (email = lower(email)),
  operator_code  text NOT NULL UNIQUE,
  operator_k     text GENERATED ALWAYS AS ('operator') STORED,
  linked_by      text REFERENCES auth_user (id),
  linked_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code)
);
