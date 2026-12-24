-- Sheet requests (Trello card 1mJYpwWj; docs/sheet-requests.md): an operator asks the forklift
-- driver for the next load from the machine's tablet, and the driver sees it on the Forklift
-- screen, takes it and marks it delivered. Off until a manager turns it on, line by line.

-- The planning lines (by their own machine) whose tablets show the Request button. A line
-- with no row here is off: nothing changes on its tablet.
CREATE TABLE sheet_request_machines (
  machine_code   text PRIMARY KEY REFERENCES machines (code) ON UPDATE CASCADE ON DELETE CASCADE,
  turned_on_by   text REFERENCES auth_user (id) ON DELETE SET NULL,
  turned_on_at   timestamptz NOT NULL DEFAULT now()
);

-- One request from a machine to the forklift. Every time is kept, so the wait per machine can
-- be measured once it is in use.
CREATE TABLE sheet_requests (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- sheets: board for a job's first step; work: what the machine before has made, for a later
  -- step; pallet_pickup, empty_pallets, scrap: the other trips a machine needs.
  kind                text NOT NULL
                        CHECK (kind IN ('sheets', 'work', 'pallet_pickup', 'empty_pallets', 'scrap')),
  -- The line's own machine (the tablet), and the step it is for, when it is for a job.
  machine_code        text NOT NULL REFERENCES machines (code) ON UPDATE CASCADE,
  job_operation_id    integer REFERENCES job_operations (id) ON DELETE SET NULL,
  wo_no               integer REFERENCES works_orders (wo_no) ON DELETE SET NULL,
  -- What was asked for, as the job said when it was asked: no one types anything.
  quantity            numeric(14, 2),
  sheet_width_16ths   integer,
  sheet_length_16ths  integer,
  grade               text NOT NULL DEFAULT '',
  flute_code          text,
  -- For `work`: the machine it comes from.
  from_machine_code   text,
  status              text NOT NULL DEFAULT 'requested'
                        CHECK (status IN ('requested', 'on_the_way', 'delivered', 'cancelled')),
  requested_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  requested_at        timestamptz NOT NULL DEFAULT now(),
  -- When the machine needs it: now, or in 15 or 30 minutes.
  needed_at           timestamptz NOT NULL DEFAULT now(),
  taken_by            text REFERENCES auth_user (id) ON DELETE SET NULL,
  taken_at            timestamptz,
  delivered_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  delivered_at        timestamptz,
  cancelled_by        text REFERENCES auth_user (id) ON DELETE SET NULL,
  cancelled_at        timestamptz,
  CHECK ((status = 'delivered') = (delivered_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE INDEX sheet_requests_open_idx ON sheet_requests (machine_code)
  WHERE status IN ('requested', 'on_the_way');
CREATE INDEX sheet_requests_requested_idx ON sheet_requests (requested_at DESC);
CREATE INDEX sheet_requests_operation_idx ON sheet_requests (job_operation_id);

SELECT track_live_changes();
