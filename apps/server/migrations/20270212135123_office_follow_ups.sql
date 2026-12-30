-- Goods the supplier delivered straight to the customer (docs/departures.md, "A drop-shipped PO
-- is received without stock"): a receipt that puts nothing into stock, closes its PO lines and
-- can be matched to the supplier's invoice. Receipts already booked all put goods into stock.
ALTER TABLE goods_receipts ADD COLUMN direct_to_customer boolean NOT NULL DEFAULT false;

-- Goods received, told to whoever watches the PO and to whoever watches an order they are for: the
-- order a line was bought for, or whose job it was bought for, else the order the PO itself names
-- (a sundry PO names its order there).
CREATE OR REPLACE FUNCTION note_goods_received(line_id integer, po_change text, order_change text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_record_change('purchaseOrder', l.po_no::text, po_change),
          note_order_change(
            coalesce((SELECT sl.order_no FROM sales_order_lines sl
                      WHERE sl.id = l.sales_order_line_id),
                     (SELECT job_order_no(job_line_id(w.sales_order_line_id, w.split_from_wo_no), w.kit_wo_no)
                      FROM works_orders w WHERE w.wo_no = l.works_order_no),
                     (SELECT po.sales_order_no FROM purchase_orders po WHERE po.po_no = l.po_no)),
            order_change, 'purchaseOrder', l.po_no::text)
  FROM purchase_order_lines l WHERE l.id = line_id;
END $$;

-- Goods delivered to the customer never arrived here, so watchers are told so.
CREATE OR REPLACE FUNCTION goods_received_noted() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  direct boolean := (SELECT g.direct_to_customer FROM goods_receipts g WHERE g.grn_no = NEW.grn_no);
BEGIN
  PERFORM note_goods_received(NEW.po_line_id,
                              CASE WHEN direct THEN 'received_direct' ELSE 'received' END,
                              CASE WHEN direct THEN 'goods_direct' ELSE 'goods_received' END);
  RETURN NULL;
END $$;

-- Who a carrier's freight is billed to, its class and the usual carrier, kept on the customer and
-- on a delivery address (which wins), and copied onto each new BOL that goes by carrier.
ALTER TABLE customers
  ADD COLUMN carrier_name text NOT NULL DEFAULT '',
  ADD COLUMN freight_bill_to text NOT NULL DEFAULT '',
  ADD COLUMN freight_class text NOT NULL DEFAULT '';
ALTER TABLE delivery_addresses
  ADD COLUMN carrier_name text NOT NULL DEFAULT '',
  ADD COLUMN freight_bill_to text NOT NULL DEFAULT '',
  ADD COLUMN freight_class text NOT NULL DEFAULT '';

-- An uploaded proof of delivery the customer may open from their order-status page. The ones
-- already uploaded stay between us until somebody ticks them.
ALTER TABLE despatch_proofs ADD COLUMN customer_may_see boolean NOT NULL DEFAULT false;

-- The order desk: who hears of customers' requests, and of delivery problems nobody else is told
-- of, whatever their roles. Set by an admin beside the rep a person is.
ALTER TABLE staff_preferences ADD COLUMN order_desk boolean NOT NULL DEFAULT false;

-- What happens next about an order line due later than promised, and whose job it is, in Later
-- than promised (docs/sales.md, "Moved dates"). `owner` is a staff email, as a CRM task's is.
CREATE TABLE late_order_steps (
  sales_order_line_id integer PRIMARY KEY REFERENCES sales_order_lines(id) ON DELETE CASCADE,
  next_step text NOT NULL,
  owner text,
  updated_by text REFERENCES auth_user(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Its changes show in the order's History, under the line.
INSERT INTO change_history_tables
  (table_name, root_table, root_expr, label_column, skipped_columns) VALUES
  ('late_order_steps', 'sales_orders',
   '(SELECT order_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '(SELECT line_no FROM sales_order_lines WHERE id = ($1->>''sales_order_line_id'')::int)',
   '{sales_order_line_id}');
SELECT track_change_history();
SELECT track_live_changes();
