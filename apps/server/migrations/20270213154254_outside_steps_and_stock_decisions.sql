-- A job finished on board it was given from stock keeps that decision (docs/departures.md,
-- "Board sourcing is decided, then processed"): it is what the job was cut from. Only a decision
-- nobody made, or an order never placed, is cancelled with the job.
CREATE OR REPLACE FUNCTION board_decisions_close_with_job() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'complete' THEN
    WITH used AS (
      UPDATE board_decisions
      SET status = 'processed', processed_at = now()
      WHERE wo_no = NEW.wo_no AND status = 'decided' AND choice = 'stock'
      RETURNING id
    )
    INSERT INTO board_decision_events (decision_id, action, note)
    SELECT id, 'processed', 'The job was completed.' FROM used;
  END IF;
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

-- The jobs already finished get back the stock board their decision named: the ones the rule
-- above cancelled (nobody's name is on it), straight after they were decided.
WITH kept AS (
  UPDATE board_decisions d
  SET status = 'processed', processed_at = d.cancelled_at, cancelled_at = NULL, cancel_reason = ''
  WHERE d.status = 'cancelled' AND d.choice = 'stock' AND d.cancelled_by IS NULL
    AND d.cancel_reason = 'The job was completed.'
    AND (SELECT e.action FROM board_decision_events e
         WHERE e.decision_id = d.id AND e.action <> 'cancelled'
         ORDER BY e.id DESC LIMIT 1) = 'decided'
  RETURNING d.id
)
INSERT INTO board_decision_events (decision_id, action, note)
SELECT id, 'processed', 'Kept: the job was made from this board.' FROM kept;

-- What a quote's outside work was priced at (domain `QuotedOutsideWork`): the supplier, price and
-- shipping the outside step's purchase order starts from.
ALTER TABLE spec_versions
  ADD COLUMN outside_work jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(outside_work) = 'array');

-- What the last acknowledgement sent said (domain `AckSnapshot`), so the next one can say what
-- changed. Null for one sent before this was kept.
ALTER TABLE sales_orders ADD COLUMN ack_sent_snapshot jsonb;
