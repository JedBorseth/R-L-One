-- Asking a colleague for a step only their role may do (docs/notifications.md, "Asking for
-- something only another role can do"): approve an item, receive goods, issue board, credit a
-- return, change a customer's terms.
CREATE TABLE staff_asks (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN
                ('approveItem', 'receiveGoods', 'issueBoard', 'creditReturn', 'customerTerms')),
  -- The record's number or code, and how its notifications name its kind.
  record_kind text NOT NULL,
  record_key  text NOT NULL CHECK (record_key <> ''),
  label       text NOT NULL,
  path        text NOT NULL,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  asked_by    text REFERENCES auth_user (id) ON DELETE SET NULL,
  asked_name  text NOT NULL,
  asked_at    timestamptz NOT NULL DEFAULT now(),
  -- Who was told, by name, as they were then.
  told        text[] NOT NULL DEFAULT '{}',
  -- When the work was done, or somebody took it off the list (`closed_by`).
  closed_at   timestamptz,
  closed_by   text REFERENCES auth_user (id) ON DELETE SET NULL
);
-- One waits on a record at a time: asking again finds it.
CREATE UNIQUE INDEX staff_asks_waiting_idx ON staff_asks (kind, record_key) WHERE closed_at IS NULL;

-- A request leaves everyone's list when it closes, however it does, with its unread notices.
CREATE FUNCTION staff_ask_notices_follow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications
  WHERE kind = 'approval' AND read_at IS NULL
    AND record_kind = OLD.record_kind AND record_key = OLD.record_key AND path = OLD.path;
  RETURN NULL;
END $$;
CREATE TRIGGER staff_ask_notices_follow AFTER UPDATE OF closed_at ON staff_asks
  FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL)
  EXECUTE FUNCTION staff_ask_notices_follow();

CREATE FUNCTION close_staff_asks(ask text, key text) RETURNS void LANGUAGE sql AS $$
  UPDATE staff_asks SET closed_at = now()
  WHERE kind = ask AND record_key = key AND closed_at IS NULL
$$;

-- The work itself closes the request, whichever screen it is done on.
CREATE FUNCTION staff_asks_item_decided() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM close_staff_asks('approveItem', s.spec_no::text) FROM specs s WHERE s.id = NEW.spec_id;
  RETURN NULL;
END $$;
CREATE TRIGGER staff_asks_item_decided AFTER UPDATE OF status ON spec_versions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status
                     AND NEW.status NOT IN ('pending', 'unapproved'))
  EXECUTE FUNCTION staff_asks_item_decided();

CREATE FUNCTION staff_asks_item_moved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM close_staff_asks('approveItem', OLD.spec_no::text);
  RETURN NULL;
END $$;
CREATE TRIGGER staff_asks_item_archived AFTER UPDATE OF archived, spec_no ON specs
  FOR EACH ROW WHEN (NEW.archived OR OLD.spec_no IS DISTINCT FROM NEW.spec_no)
  EXECUTE FUNCTION staff_asks_item_moved();
CREATE TRIGGER staff_asks_item_deleted AFTER DELETE ON specs
  FOR EACH ROW EXECUTE FUNCTION staff_asks_item_moved();

CREATE FUNCTION staff_asks_po_done() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM close_staff_asks('receiveGoods', NEW.po_no::text);
  RETURN NULL;
END $$;
CREATE TRIGGER staff_asks_goods_received AFTER INSERT ON goods_receipts
  FOR EACH ROW EXECUTE FUNCTION staff_asks_po_done();
CREATE TRIGGER staff_asks_po_closed AFTER UPDATE OF status ON purchase_orders
  FOR EACH ROW WHEN (NEW.status <> 'open') EXECUTE FUNCTION staff_asks_po_done();

CREATE FUNCTION staff_asks_job_done() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM close_staff_asks('issueBoard', NEW.wo_no::text);
  RETURN NULL;
END $$;
CREATE TRIGGER staff_asks_board_issued AFTER INSERT ON material_issues
  FOR EACH ROW WHEN (NEW.quantity > 0) EXECUTE FUNCTION staff_asks_job_done();
CREATE TRIGGER staff_asks_job_closed AFTER UPDATE OF status ON works_orders
  FOR EACH ROW WHEN (NEW.status IN ('complete', 'cancelled'))
  EXECUTE FUNCTION staff_asks_job_done();

CREATE FUNCTION staff_asks_return_done() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM close_staff_asks('creditReturn', NEW.id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER staff_asks_return_done
  AFTER UPDATE OF credit_note_id, no_credit_at, cancelled_at ON customer_returns
  FOR EACH ROW WHEN (NEW.credit_note_id IS NOT NULL OR NEW.no_credit_at IS NOT NULL
                     OR NEW.cancelled_at IS NOT NULL)
  EXECUTE FUNCTION staff_asks_return_done();

CREATE FUNCTION staff_asks_terms_set() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM close_staff_asks('customerTerms', OLD.code);
  RETURN NULL;
END $$;
CREATE TRIGGER staff_asks_terms_set
  AFTER UPDATE OF code, payment_terms, credit_limit, credit_status, prepay_orders ON customers
  FOR EACH ROW WHEN ((OLD.code, OLD.payment_terms, OLD.credit_limit, OLD.credit_status,
                      OLD.prepay_orders)
                     IS DISTINCT FROM
                     (NEW.code, NEW.payment_terms, NEW.credit_limit, NEW.credit_status,
                      NEW.prepay_orders))
  EXECUTE FUNCTION staff_asks_terms_set();
CREATE TRIGGER staff_asks_customer_deleted AFTER DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION staff_asks_terms_set();

SELECT track_live_changes();
