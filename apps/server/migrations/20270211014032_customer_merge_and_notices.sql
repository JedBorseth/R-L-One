-- Merging a duplicate customer into another (docs/departures.md, "Duplicate customers are
-- merged"). The duplicate stays on file, inactive, and says which account took its records.
ALTER TABLE customers
  ADD COLUMN merged_into_code text REFERENCES customers (code) ON UPDATE CASCADE,
  ADD COLUMN merged_at timestamptz,
  ADD COLUMN merged_by text REFERENCES auth_user (id),
  ADD CONSTRAINT customers_merged_check
    CHECK (merged_into_code IS NULL OR (merged_into_code <> code AND merged_at IS NOT NULL
                                        AND inactive));
CREATE INDEX customers_merged_into_idx ON customers (merged_into_code)
  WHERE merged_into_code IS NOT NULL;

-- One more reason to be told: a customer sent a quote or order request (`request`).
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('mention', 'reply', 'watched', 'change', 'assigned', 'due', 'problem',
                  'approval', 'newJob', 'request'));

-- Goods received, told to whoever watches the PO and to whoever watches an order they are for:
-- the order a line was bought for, or whose job it was bought for (docs/notifications.md).
CREATE FUNCTION note_goods_received(line_id integer, po_change text, order_change text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('purchaseOrder', l.po_no::text, po_change),
          note_order_change(
            coalesce((SELECT sl.order_no FROM sales_order_lines sl
                      WHERE sl.id = l.sales_order_line_id),
                     (SELECT job_order_no(job_line_id(w.sales_order_line_id, w.split_from_wo_no), w.kit_wo_no)
                      FROM works_orders w WHERE w.wo_no = l.works_order_no)),
            order_change, 'purchaseOrder', l.po_no::text)
  FROM purchase_order_lines l WHERE l.id = line_id;
END $$;

CREATE FUNCTION goods_received_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_goods_received(NEW.po_line_id, 'received', 'goods_received');
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER INSERT ON goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION goods_received_noted();

CREATE FUNCTION goods_receipt_cancelled_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_goods_received(gl.po_line_id, 'receipt_cancelled', 'receipt_cancelled')
  FROM goods_receipt_lines gl WHERE gl.grn_no = NEW.grn_no;
  RETURN NULL;
END $$;
CREATE TRIGGER changes_noted AFTER UPDATE OF cancelled_at ON goods_receipts
  FOR EACH ROW WHEN (OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL)
  EXECUTE FUNCTION goods_receipt_cancelled_noted();
