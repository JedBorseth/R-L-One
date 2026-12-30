-- The original promised date, rush orders, and telling Production of new jobs
-- (docs/sales.md, "Moved dates" and "Rush"; docs/notifications.md).
--
-- Existing rows: an order line whose due date was moved later by an amendment gets its first
-- date back as the promise, and each such amendment becomes a recorded move with no reason.
-- Nothing is rush.

-- The day first promised, once we have moved it for a reason of our own; null: due_on is still
-- the promise. On-time shipping is measured against it.
ALTER TABLE sales_order_lines ADD COLUMN promised_on date;
ALTER TABLE sales_order_call_offs ADD COLUMN promised_on date;

-- Each move of a promised date: an order line's, or one call-off instalment's.
CREATE TABLE order_date_changes (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sales_order_line_id  integer NOT NULL REFERENCES sales_order_lines (id) ON DELETE CASCADE,
  call_off_id          integer REFERENCES sales_order_call_offs (id) ON DELETE CASCADE,
  from_on              date NOT NULL,
  to_on                date NOT NULL,
  -- Null: moved without saying why.
  reason               text CHECK (reason IN ('customer', 'correction', 'board', 'machine',
                                              'capacity', 'tooling', 'outwork', 'other')),
  note                 text NOT NULL DEFAULT '',
  changed_at           timestamptz NOT NULL DEFAULT now(),
  changed_by           text REFERENCES auth_user (id),
  -- When somebody told the customer the new date, and who; null: nobody has yet.
  customer_told_at     timestamptz,
  customer_told_by     text REFERENCES auth_user (id)
);
CREATE INDEX order_date_changes_line_idx ON order_date_changes (sales_order_line_id, id);
CREATE INDEX order_date_changes_call_off_idx ON order_date_changes (call_off_id)
  WHERE call_off_id IS NOT NULL;

UPDATE sales_order_lines l SET promised_on = f.old_due_on
FROM (
  SELECT DISTINCT ON (a.sales_order_line_id) a.sales_order_line_id, a.old_due_on
  FROM sales_order_line_amendments a
  WHERE a.old_due_on <> a.new_due_on
  ORDER BY a.sales_order_line_id, a.amended_at, a.id
) f
WHERE f.sales_order_line_id = l.id AND f.old_due_on < l.due_on;

INSERT INTO order_date_changes
  (sales_order_line_id, from_on, to_on, note, changed_at, changed_by)
SELECT a.sales_order_line_id, a.old_due_on, a.new_due_on, a.note, a.amended_at, a.amended_by
FROM sales_order_line_amendments a
JOIN sales_order_lines l ON l.id = a.sales_order_line_id
WHERE l.promised_on IS NOT NULL AND a.old_due_on <> a.new_due_on
ORDER BY a.amended_at, a.id;

-- Rush: an order line's, or a job's of its own when it makes stock or a sample.
ALTER TABLE sales_order_lines ADD COLUMN rush boolean NOT NULL DEFAULT false;
ALTER TABLE works_orders ADD COLUMN rush boolean NOT NULL DEFAULT false;

-- One more reason to be told: jobs somebody raised, for Production staff.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'watched', 'change', 'assigned', 'due', 'problem',
                  'approval', 'newJob'));

SELECT track_live_changes();
