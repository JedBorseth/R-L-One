-- Problems reported from the shop floor tablets (Trello card 118; docs/floor-problems.md): an
-- operator taps Problem on the job, picks the kind, says whether the machine is still running
-- and adds a photo if it helps. The people set for the kind are alerted on the bell, and the
-- operator sees the problem go from Sent to Seen to Fixed. Off until a manager turns it on,
-- line by line.

-- The planning lines (by their own machine) whose tablets show the Problem button. A line with
-- no row here is off: nothing changes on its tablet.
CREATE TABLE floor_problem_machines (
  machine_code   text PRIMARY KEY REFERENCES machines (code) ON UPDATE CASCADE ON DELETE CASCADE,
  turned_on_by   text REFERENCES auth_user (id) ON DELETE SET NULL,
  turned_on_at   timestamptz NOT NULL DEFAULT now()
);

-- Who each kind of problem alerts: a member of staff, or everyone holding a role. A kind with
-- no rows alerts the managers.
CREATE TABLE floor_problem_recipients (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  problem_type  text NOT NULL
                  CHECK (problem_type IN ('board', 'die', 'plate', 'machine', 'quality', 'job_sheet')),
  user_id       text REFERENCES auth_user (id) ON DELETE CASCADE,
  role          text,
  CHECK ((user_id IS NULL) <> (role IS NULL))
);
CREATE UNIQUE INDEX floor_problem_recipients_user_idx
  ON floor_problem_recipients (problem_type, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX floor_problem_recipients_role_idx
  ON floor_problem_recipients (problem_type, role) WHERE role IS NOT NULL;

-- One problem reported from a tablet, with what RL One knew about it then: nobody types the job,
-- the machine, the board's supplier and PO, or the die's or plate's number.
CREATE TABLE floor_problems (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  problem_type        text NOT NULL
                        CHECK (problem_type IN ('board', 'die', 'plate', 'machine', 'quality', 'job_sheet')),
  status              text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'seen', 'fixed')),
  -- The machine is stopped, or still running.
  stopped             boolean NOT NULL,
  -- The line's own machine (the tablet), and the step the job was on.
  machine_code        text NOT NULL REFERENCES machines (code) ON UPDATE CASCADE,
  job_operation_id    integer REFERENCES job_operations (id) ON DELETE SET NULL,
  wo_no               integer REFERENCES works_orders (wo_no) ON DELETE SET NULL,
  -- The operator picked on the tablet (reference_codes kind 'operator').
  operator_code       text,
  -- A board problem: the supplier and PO of the job's board, when it was bought for the job.
  supplier_code       text REFERENCES suppliers (code) ON UPDATE CASCADE ON DELETE SET NULL,
  po_no               integer REFERENCES purchase_orders (po_no) ON DELETE SET NULL,
  -- A die or plate problem: the tool the item names, and its number as it was then.
  tooling_id          integer REFERENCES tooling (id) ON DELETE SET NULL,
  tooling_number      text,
  note                text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  -- The photo, kept in the job's Documents.
  attachment_id       integer REFERENCES attachments (id) ON DELETE SET NULL,
  -- Who was alerted, by name, when it was reported.
  alerted             text[] NOT NULL DEFAULT '{}',
  reported_by         text REFERENCES auth_user (id) ON DELETE SET NULL,
  reported_at         timestamptz NOT NULL DEFAULT now(),
  seen_by             text REFERENCES auth_user (id) ON DELETE SET NULL,
  seen_at             timestamptz,
  fixed_by            text REFERENCES auth_user (id) ON DELETE SET NULL,
  fixed_at            timestamptz,
  -- The office's last short reply, shown on the tablet ("OK to run").
  reply               text CHECK (length(reply) <= 200),
  replied_by          text REFERENCES auth_user (id) ON DELETE SET NULL,
  CHECK ((status = 'fixed') = (fixed_at IS NOT NULL)),
  CHECK ((status = 'sent') = (seen_at IS NULL))
);
CREATE INDEX floor_problems_open_idx ON floor_problems (machine_code) WHERE status <> 'fixed';
CREATE INDEX floor_problems_reported_idx ON floor_problems (reported_at DESC);
CREATE INDEX floor_problems_wo_idx ON floor_problems (wo_no);

-- The bell carries the alert: one more reason to be told.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'watched', 'change', 'assigned', 'due', 'problem'));

SELECT track_live_changes();
