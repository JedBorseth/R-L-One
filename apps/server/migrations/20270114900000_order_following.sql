-- Following orders from the customer's PO to delivery, and lists by rep
-- (docs/notifications.md, "Watching"; docs/sales.md, "Following orders").

-- The rep a member of staff is: "My customers" are the customers with this rep code.
ALTER TABLE staff_preferences
  ADD COLUMN rep_code text,
  ADD COLUMN rep_k text GENERATED ALWAYS AS ('rep') STORED,
  ADD FOREIGN KEY (rep_k, rep_code) REFERENCES reference_codes (kind, code);
CREATE INDEX staff_preferences_rep_idx ON staff_preferences (rep_code) WHERE rep_code IS NOT NULL;
CREATE INDEX customers_rep_idx ON customers (rep_code);

-- Watches a new order for the reps whose customer it is, if they asked for that in their
-- settings. Only orders a signed-in member of staff raises: the importer and the seed
-- (`rlone.history_brief`) watch nothing for anybody. Someone who stopped stays stopped.
CREATE FUNCTION record_watches_rep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF nullif(current_setting('rlone.user_id', true), '') IS NULL
     OR coalesce(current_setting('rlone.history_brief', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  INSERT INTO record_watches (user_id, record_kind, record_key, watching)
  SELECT p.user_id, 'salesOrder', NEW.order_no::text, true
  FROM customers c
  JOIN staff_preferences p ON p.rep_code = c.rep_code
  WHERE c.code = NEW.customer_code AND p.notifications -> 'autoWatchCustomers' = 'true'
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

CREATE TRIGGER record_watches_rep AFTER INSERT ON sales_orders
  FOR EACH ROW EXECUTE FUNCTION record_watches_rep();

-- `note_record_change` for what happens to an order in the plant: the change is to one of its
-- jobs or BOLs (`about_kind`, `about_key`), told to whoever watches the order.
CREATE FUNCTION note_order_change(order_no integer, change text, about_kind text, about_key text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  actor text := nullif(current_setting('rlone.user_id', true), '');
BEGIN
  IF change IS NULL OR order_no IS NULL OR actor IS NULL
     OR coalesce(current_setting('rlone.history_brief', true), '') = 'on'
     OR NOT EXISTS (SELECT 1 FROM record_watches w
                    WHERE w.record_kind = 'salesOrder' AND w.record_key = order_no::text
                      AND w.watching AND w.user_id <> actor) THEN
    RETURN;
  END IF;
  PERFORM set_config(
    'rlone.record_changes',
    coalesce(current_setting('rlone.record_changes', true), '')
      || jsonb_build_array('salesOrder', order_no::text, change, about_kind, about_key)::text
      || E'\n',
    true);
END $$;

-- The order a job is made for: its order line's, or for a kit's component job, the kit's.
CREATE FUNCTION job_order_no(line_id integer, kit_wo_no integer) RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT l.order_no FROM sales_order_lines l
  WHERE l.id = coalesce(line_id, (SELECT k.sales_order_line_id FROM works_orders k
                                  WHERE k.wo_no = job_order_no.kit_wo_no))
$$;

-- An order's jobs: started and completed.
CREATE FUNCTION order_job_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_order_change(
    job_order_no(NEW.sales_order_line_id, NEW.kit_wo_no),
    CASE
      WHEN NEW.status = 'complete' THEN 'job_complete'
      WHEN NEW.status = 'in_progress' AND OLD.status = 'open' THEN 'job_started'
    END,
    'job', NEW.wo_no::text);
  RETURN NULL;
END $$;
CREATE TRIGGER order_changes_noted AFTER UPDATE OF status ON works_orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION order_job_changes_noted();

-- An order's despatches: shipped, and the BOL cancelled after.
CREATE FUNCTION order_shipped_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_order_change(
    (SELECT l.order_no FROM sales_order_lines l WHERE l.id = NEW.sales_order_line_id),
    'shipped', 'despatch', NEW.despatch_no::text);
  RETURN NULL;
END $$;
CREATE TRIGGER order_changes_noted AFTER INSERT ON despatch_lines
  FOR EACH ROW EXECUTE FUNCTION order_shipped_noted();

CREATE FUNCTION order_despatch_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_order_change(o.order_no, 'despatch_cancelled', 'despatch', NEW.despatch_no::text)
  FROM (SELECT DISTINCT l.order_no FROM despatch_lines dl
        JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
        WHERE dl.despatch_no = NEW.despatch_no) o;
  RETURN NULL;
END $$;
CREATE TRIGGER order_changes_noted AFTER UPDATE OF status ON despatch_notes
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelled')
  EXECUTE FUNCTION order_despatch_changes_noted();

-- What the driver recorded at the door: delivered, short, damaged or refused.
CREATE FUNCTION order_delivery_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.outcome IS DISTINCT FROM OLD.outcome THEN
    PERFORM note_order_change(o.order_no, NEW.outcome, 'despatch', NEW.despatch_no::text)
    FROM (SELECT DISTINCT l.order_no FROM despatch_lines dl
          JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
          WHERE dl.despatch_no = NEW.despatch_no) o;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER order_changes_noted AFTER INSERT OR UPDATE OF outcome ON stop_deliveries
  FOR EACH ROW EXECUTE FUNCTION order_delivery_changes_noted();
