-- Watching records, and what each person is notified about (docs/notifications.md).

-- Two more reasons to be told: a comment on a record someone watches (`watched`), and a key
-- change to one (`change`).
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'watched', 'change', 'assigned', 'due'));

-- Who watches which record, keyed as comments are. A row with `watching` false is someone who
-- stopped: watching automatically never starts again for them.
CREATE TABLE record_watches (
  user_id      text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  record_kind  text NOT NULL CHECK (record_kind IN (
                 'customer', 'supplier', 'spec', 'quote', 'salesOrder', 'job',
                 'purchaseOrder', 'despatch', 'invoice', 'trip'
               )),
  record_key   text NOT NULL CHECK (length(record_key) BETWEEN 1 AND 40),
  watching     boolean NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, record_kind, record_key)
);
CREATE INDEX record_watches_record_idx ON record_watches (record_kind, record_key) WHERE watching;

-- What each person changed from the defaults in NotificationSettings (packages/domain):
-- {"reply": {"bell": true, "push": false}, "autoWatchCreate": true}. Anything left out is the
-- default.
ALTER TABLE staff_preferences ADD COLUMN notifications jsonb NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(notifications) = 'object');

-- A customer's or supplier's new code takes its comments, notifications and watches along.
CREATE OR REPLACE FUNCTION comments_follow_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rec_kind text := CASE TG_TABLE_NAME WHEN 'customers' THEN 'customer' ELSE 'supplier' END;
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    UPDATE comments SET record_key = NEW.code
    WHERE record_kind = rec_kind AND record_key = OLD.code;
    UPDATE notifications
    SET record_key = NEW.code,
        path = replace(path, '/' || OLD.code, '/' || NEW.code)
    WHERE record_kind = rec_kind AND record_key = OLD.code;
    UPDATE record_watches SET record_key = NEW.code
    WHERE record_kind = rec_kind AND record_key = OLD.code;
  END IF;
  RETURN NEW;
END $$;

-- A deleted record takes its watches with it, so one given its number or code later starts
-- with none. Its arguments: the kind of record, and the column its page names it by.
CREATE FUNCTION record_watches_forget() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM record_watches
  WHERE record_kind = TG_ARGV[0] AND record_key = upper(to_jsonb(OLD) ->> TG_ARGV[1]);
  RETURN NULL;
END $$;

CREATE TRIGGER record_watches_forget AFTER DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('customer', 'code');
CREATE TRIGGER record_watches_forget AFTER DELETE ON suppliers
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('supplier', 'code');
CREATE TRIGGER record_watches_forget AFTER DELETE ON specs
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('spec', 'item_no');
CREATE TRIGGER record_watches_forget AFTER DELETE ON quotes
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('quote', 'quote_no');
CREATE TRIGGER record_watches_forget AFTER DELETE ON trips
  FOR EACH ROW EXECUTE FUNCTION record_watches_forget('trip', 'trip_no');

-- Watches a quote, order or item for whoever creates it, if they asked for that in their
-- settings. Same arguments as `record_watches_forget`.
CREATE FUNCTION record_watches_creator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO record_watches (user_id, record_kind, record_key, watching)
  SELECT p.user_id, TG_ARGV[0], upper(to_jsonb(NEW) ->> TG_ARGV[1]), true
  FROM staff_preferences p
  WHERE p.user_id = nullif(current_setting('rlone.user_id', true), '')
    AND p.notifications -> 'autoWatchCreate' = 'true'
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

CREATE TRIGGER record_watches_creator AFTER INSERT ON quotes
  FOR EACH ROW EXECUTE FUNCTION record_watches_creator('quote', 'quote_no');
CREATE TRIGGER record_watches_creator AFTER INSERT ON sales_orders
  FOR EACH ROW EXECUTE FUNCTION record_watches_creator('salesOrder', 'order_no');
CREATE TRIGGER record_watches_creator AFTER INSERT ON specs
  FOR EACH ROW EXECUTE FUNCTION record_watches_creator('spec', 'item_no');

-- Notes a key change to a record somebody else watches, for the server to tell them once the
-- call is done (apps/server/src/watching/ChangeNotices.ts). Kept in a setting that lasts for
-- the transaction, one JSON array a line, so a save that is undone tells nobody. Only a signed-in
-- member of staff's changes count: the importer, the seed and SQL run by hand tell nobody.
CREATE FUNCTION note_record_change(rec_kind text, rec_key text, change text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  actor text := nullif(current_setting('rlone.user_id', true), '');
BEGIN
  IF change IS NULL OR rec_key IS NULL OR actor IS NULL
     OR coalesce(current_setting('rlone.history_brief', true), '') = 'on'
     OR NOT EXISTS (SELECT 1 FROM record_watches w
                    WHERE w.record_kind = rec_kind AND w.record_key = rec_key
                      AND w.watching AND w.user_id <> actor) THEN
    RETURN;
  END IF;
  PERFORM set_config(
    'rlone.record_changes',
    coalesce(current_setting('rlone.record_changes', true), '')
      || jsonb_build_array(rec_kind, rec_key, change)::text || E'\n',
    true);
END $$;

-- The changes watchers are told about. `RECORD_CHANGES` in apps/server/src/watching puts each
-- one in words.
CREATE FUNCTION quote_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('quote', NEW.quote_no::text, CASE
    WHEN NEW.status IS DISTINCT FROM OLD.status
      THEN CASE NEW.status WHEN 'draft' THEN 'reopened' ELSE NEW.status END
    WHEN NEW.approval_status <> 'none' THEN NEW.approval_status
  END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status, approval_status ON quotes
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status
                     OR OLD.approval_status IS DISTINCT FROM NEW.approval_status)
  EXECUTE FUNCTION quote_changes_noted();

CREATE FUNCTION sales_order_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('salesOrder', NEW.order_no::text, CASE
    WHEN NEW.status IS DISTINCT FROM OLD.status
      THEN CASE NEW.status WHEN 'open' THEN 'reopened' ELSE NEW.status END
    WHEN OLD.ack_sent_at IS NULL THEN 'acknowledged'
  END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status, ack_sent_at ON sales_orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status
                     OR OLD.ack_sent_at IS DISTINCT FROM NEW.ack_sent_at)
  EXECUTE FUNCTION sales_order_changes_noted();

CREATE FUNCTION works_order_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('job', NEW.wo_no::text, CASE
    WHEN NEW.status IN ('complete', 'cancelled') THEN NEW.status
    WHEN OLD.status IN ('complete', 'cancelled') THEN 'reopened'
    WHEN NEW.status = 'in_progress' THEN 'started'
  END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status ON works_orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION works_order_changes_noted();

-- An approved item going live is its first order, which the order tells better.
CREATE FUNCTION spec_version_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'dead' OR (NEW.status = 'approved' AND OLD.status <> 'live') THEN
    PERFORM note_record_change('spec', upper(s.item_no), NEW.status)
    FROM specs s WHERE s.id = NEW.spec_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status ON spec_versions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION spec_version_changes_noted();

CREATE FUNCTION purchase_order_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('purchaseOrder', NEW.po_no::text,
    CASE NEW.status WHEN 'open' THEN 'reopened' ELSE NEW.status END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status ON purchase_orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION purchase_order_changes_noted();

CREATE FUNCTION despatch_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('despatch', NEW.despatch_no::text,
    CASE NEW.status WHEN 'cancelled' THEN 'cancelled' END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status ON despatch_notes
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION despatch_changes_noted();

-- What the driver recorded at the door: delivered, short, damaged or refused.
CREATE FUNCTION stop_delivery_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.outcome IS DISTINCT FROM OLD.outcome THEN
    PERFORM note_record_change('despatch', NEW.despatch_no::text, NEW.outcome);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER INSERT OR UPDATE OF outcome ON stop_deliveries
  FOR EACH ROW EXECUTE FUNCTION stop_delivery_changes_noted();

CREATE FUNCTION invoice_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('invoice', NEW.invoice_no::text,
    CASE WHEN NEW.status IN ('issued', 'void') THEN NEW.status END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status ON invoices
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION invoice_changes_noted();

CREATE FUNCTION trip_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('trip', NEW.trip_no::text,
    CASE WHEN NEW.status IN ('dispatched', 'done') THEN NEW.status END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF status ON trips
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION trip_changes_noted();

CREATE FUNCTION customer_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('customer', NEW.code, CASE
    WHEN NEW.credit_status = 'on_stop' THEN 'on_stop'
    WHEN OLD.credit_status = 'on_stop' THEN 'off_stop'
  END);
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF credit_status ON customers
  FOR EACH ROW WHEN (OLD.credit_status IS DISTINCT FROM NEW.credit_status)
  EXECUTE FUNCTION customer_changes_noted();

SELECT track_live_changes();
