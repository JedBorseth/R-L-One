-- The planning board's weekly crew: which operators run which machine in a given week.
--
-- Operators are reference codes of kind 'operator', and each machine has a crew size. The
-- roster says who runs what: one per week (the Monday that starts it) and per machine; the
-- board compares it with the machine's crew size.
-- Rows hang off the planning resource the board shows (JSP for the Jumbo, AOL for the AOPACK),
-- though any machine may carry a crew. See docs/orderline-departures.md ("Planning board").

CREATE TABLE crew_assignments (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  week_of        date NOT NULL CHECK (extract(isodow FROM week_of) = 1),
  machine_code   text NOT NULL REFERENCES machines (code),
  operator_code  text NOT NULL,
  operator_k     text GENERATED ALWAYS AS ('operator') STORED,
  created_by     text REFERENCES auth_user (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (week_of, machine_code, operator_code),
  FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX crew_assignments_operator_idx ON crew_assignments (operator_code, week_of);

-- The board lists operations nobody has planned yet (planned_on NULL) in its drawer.
CREATE INDEX job_operations_unplanned_idx ON job_operations (wo_no)
  WHERE planned_on IS NULL AND completed_at IS NULL;
