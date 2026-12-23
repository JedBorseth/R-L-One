-- Expected deliveries (Trello card gzqTGmMy; skills/rl-one/help/purchasing-stock/expected-deliveries.md): when
-- the office expects each PO line still to come to arrive, kept apart from the line's due date,
-- which is locked once the PO is sent, so RL One can show how late suppliers run.
--
-- A line with no row here, or no `eta_on`, is expected on its collection trip's day (our
-- pickups), else on its due date, and is not confirmed.
CREATE TABLE po_line_etas (
  po_line_id          integer PRIMARY KEY REFERENCES purchase_order_lines (id) ON DELETE CASCADE,
  -- The ETA the office set; null while it has set none (only an unload spot or pallets).
  eta_on              date,
  -- Morning or afternoon; null for any time that day.
  eta_part            text CHECK (eta_part IN ('am', 'pm')),
  -- The supplier has confirmed the ETA.
  confirmed           boolean NOT NULL DEFAULT false,
  -- Where the forklift puts it: the staging area, or straight to a machine.
  unload_spot         text CHECK (unload_spot IN ('staging', 'machine')),
  unload_machine_code text REFERENCES machines (code) ON UPDATE CASCADE,
  -- Pallets the supplier says are coming, when the office knows better than the estimate.
  pallets             integer CHECK (pallets BETWEEN 0 AND 999),
  updated_by          text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((unload_spot = 'machine') = (unload_machine_code IS NOT NULL))
);
CREATE INDEX po_line_etas_eta_idx ON po_line_etas (eta_on);

-- Every change to a line's ETA or its confirmation: from what to what, who, when and why.
CREATE TABLE po_line_eta_changes (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_line_id      integer NOT NULL REFERENCES purchase_order_lines (id) ON DELETE CASCADE,
  -- What the ETA was before (the due date or trip day when none had been set).
  from_on         date,
  from_part       text CHECK (from_part IN ('am', 'pm')),
  to_on           date NOT NULL,
  to_part         text CHECK (to_part IN ('am', 'pm')),
  confirmed       boolean NOT NULL,
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  changed_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  changed_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX po_line_eta_changes_line_idx ON po_line_eta_changes (po_line_id, changed_at DESC);

SELECT track_live_changes();
