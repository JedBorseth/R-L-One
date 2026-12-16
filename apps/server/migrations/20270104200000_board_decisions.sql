-- Board sourcing decisions (docs/orderline-departures.md, "Board sourcing is decided, then
-- processed"): the office sends a job that needs board to the person who decides where its
-- board comes from; they choose stock sheets (a stock board part and how many sheets) or an
-- order (supplier, sheets, price, due date), or send it back with a question; the office then
-- processes the decision, raising the board PO or printing the job sheet with the stock sheet.
--
-- One row per time a job is sent. A job has at most one open decision (waiting, decided or
-- returned to the office); a returned one is sent again on the same row. Every step is kept in
-- board_decision_events, so the job shows who did what and when.
CREATE TABLE board_decisions (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no               integer NOT NULL REFERENCES works_orders (wo_no) ON DELETE CASCADE,
  status              text NOT NULL DEFAULT 'awaiting_decision'
                        CHECK (status IN ('awaiting_decision', 'decided', 'returned', 'processed',
                                          'cancelled')),
  send_note           text NOT NULL DEFAULT '' CHECK (length(send_note) <= 1000),
  sent_by             text REFERENCES auth_user (id),
  sent_at             timestamptz NOT NULL DEFAULT now(),
  -- The decision: stock sheets, or board ordered for the job.
  choice              text CHECK (choice IN ('stock', 'order')),
  stock_part_id       integer REFERENCES parts (id),
  supplier_code       text REFERENCES suppliers (code) ON UPDATE CASCADE,
  sheets              integer CHECK (sheets > 0),
  -- Blanks per sheet on the chosen sheet, and its size.
  number_up           integer CHECK (number_up > 0),
  sheet_deckle_16ths  integer CHECK (sheet_deckle_16ths > 0),
  sheet_chop_16ths    integer CHECK (sheet_chop_16ths > 0),
  -- An order's price; null takes the supplier's band price when the PO is raised.
  price_per_msf       numeric(12, 4) CHECK (price_per_msf >= 0),
  due_on              date,
  decision_note       text NOT NULL DEFAULT '' CHECK (length(decision_note) <= 1000),
  decided_by          text REFERENCES auth_user (id),
  decided_at          timestamptz,
  return_note         text NOT NULL DEFAULT '' CHECK (length(return_note) <= 1000),
  returned_by         text REFERENCES auth_user (id),
  returned_at         timestamptz,
  processed_by        text REFERENCES auth_user (id),
  processed_at        timestamptz,
  po_no               integer REFERENCES purchase_orders (po_no),
  cancel_reason       text NOT NULL DEFAULT '' CHECK (length(cancel_reason) <= 1000),
  cancelled_by        text REFERENCES auth_user (id),
  cancelled_at        timestamptz,
  CHECK (choice IS DISTINCT FROM 'stock'
         OR (stock_part_id IS NOT NULL AND sheets IS NOT NULL AND supplier_code IS NULL)),
  CHECK (choice IS DISTINCT FROM 'order'
         OR (supplier_code IS NOT NULL AND sheets IS NOT NULL AND stock_part_id IS NULL)),
  CHECK (status NOT IN ('decided', 'processed') OR choice IS NOT NULL),
  CHECK ((status = 'processed') = (processed_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

-- At most one open decision per job.
CREATE UNIQUE INDEX board_decisions_open_job_idx ON board_decisions (wo_no)
  WHERE status IN ('awaiting_decision', 'decided', 'returned');
CREATE INDEX board_decisions_job_idx ON board_decisions (wo_no, id);
CREATE INDEX board_decisions_open_idx ON board_decisions (status)
  WHERE status IN ('awaiting_decision', 'decided', 'returned');

CREATE TABLE board_decision_events (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  decision_id  integer NOT NULL REFERENCES board_decisions (id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN ('sent', 'resent', 'decided', 'returned',
                                               'processed', 'cancelled')),
  -- What was decided, in words, as it stood at the time ("Stock sheets: ...").
  summary      text NOT NULL DEFAULT '',
  note         text NOT NULL DEFAULT '',
  created_by   text REFERENCES auth_user (id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_decision_events_decision_idx ON board_decision_events (decision_id, id);

-- A job that is cancelled or completed, however that happens, no longer waits for a board
-- decision: its open decision is cancelled with the reason.
CREATE FUNCTION board_decisions_close_with_job() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  WITH closed AS (
    UPDATE board_decisions
    SET status = 'cancelled', cancelled_at = now(),
        cancel_reason = CASE NEW.status WHEN 'cancelled' THEN 'The job was cancelled.'
                                        ELSE 'The job was completed.' END
    WHERE wo_no = NEW.wo_no AND status IN ('awaiting_decision', 'decided', 'returned')
    RETURNING id, cancel_reason
  )
  INSERT INTO board_decision_events (decision_id, action, note)
  SELECT id, 'cancelled', cancel_reason FROM closed;
  RETURN NULL;
END;
$$;

CREATE TRIGGER board_decisions_close_with_job
  AFTER UPDATE OF status ON works_orders
  FOR EACH ROW
  WHEN (NEW.status IN ('cancelled', 'complete') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION board_decisions_close_with_job();

-- Put the new tables in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
