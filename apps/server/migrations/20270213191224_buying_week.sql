-- What a week of buying needs of purchase orders, supplier invoices and quote requests.

-- 1. The supplier's own number for our order ----------------------------------------------
-- What the supplier calls it, from their acknowledgement. Not printed and not part of
-- purchase_order_digest: writing it down doesn't change what was ordered.
ALTER TABLE purchase_orders ADD COLUMN supplier_order_no text NOT NULL DEFAULT '';

-- ⌘K finds a PO by it, and by the jobs its lines buy for.
CREATE OR REPLACE VIEW search_purchase_order_docs AS
SELECT po.po_no AS id, 'purchase_order' AS kind, po.po_no::text AS key, po.po_no::text AS number,
       s.name AS title,
       concat_ws(' · ', nullif(l.first_description, '')
                   || CASE WHEN l.lines > 1 THEN ' +' || l.lines - 1 || ' more' ELSE '' END,
                 'Order ' || po.sales_order_no) AS subtitle,
       po.supplier_code AS account_code, po.status, po.status = 'open' AS is_open,
       po.order_date AS doc_date, po.po_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', po.po_no, s.code, s.name, po.sales_order_no,
                             po.supplier_order_no, l.words))
         AS haystack
FROM purchase_orders po
JOIN suppliers s ON s.code = po.supplier_code
CROSS JOIN LATERAL (
  SELECT count(*) AS lines,
         (array_agg(pol.description ORDER BY pol.line_no))[1] AS first_description,
         string_agg(concat_ws(' ', p.part_no, pol.description, pol.supplier_ref,
                              pol.works_order_no), ' '
                    ORDER BY pol.line_no) AS words
  FROM purchase_order_lines pol
  LEFT JOIN parts p ON p.id = pol.part_id
  WHERE pol.po_no = po.po_no
) l;

-- 2. Goods a supplier billed that have not come --------------------------------------------
-- An invoice line with a PO line and no receipt line bills goods of that PO line ahead of their
-- coming: the part of a bill above what was received, or a bill for a delivery still to come.
ALTER TABLE purchase_invoice_lines
  ADD COLUMN po_line_id integer REFERENCES purchase_order_lines (id),
  ADD CONSTRAINT purchase_invoice_lines_ahead_check
    CHECK (po_line_id IS NULL
           OR (grn_line_id IS NULL AND po_charge_id IS NULL AND charge_po_no IS NULL
               AND charge_wo_no IS NULL AND follow_up_id IS NULL AND quantity > 0));
CREATE INDEX purchase_invoice_lines_ahead_idx ON purchase_invoice_lines (po_line_id)
  WHERE po_line_id IS NOT NULL;

ALTER TABLE purchase_follow_ups DROP CONSTRAINT purchase_follow_ups_reason_check;
ALTER TABLE purchase_follow_ups ADD CONSTRAINT purchase_follow_ups_reason_check
  CHECK (reason IN ('damaged', 'over_received', 'short', 'returned', 'wrong_goods',
                    'billed_not_received'));

-- When a cleared follow-up was settled: on the supplier's credit note, by its date.
CREATE FUNCTION purchase_follow_up_settled_on(f purchase_follow_ups) RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT min(pi.accounting_date) FROM purchase_invoice_lines il
     JOIN purchase_invoices pi ON pi.id = il.invoice_id WHERE il.follow_up_id = f.id),
    (f.cleared_at AT TIME ZONE 'America/Vancouver')::date)
$$;

-- What supplier invoices bill of each live receipt line, as at a day (null: now). Goods billed
-- ahead cover the PO line's receipts that no invoice bills, the oldest first; what a credit note
-- or a cleared follow-up has settled of them covers nothing.
--   received  what came, less what went back out of stock
--   covered   billed ahead, of what no invoice line bills for the receipt itself
--   unbilled  received and on no invoice
CREATE FUNCTION purchase_receipt_billing(as_of date)
RETURNS TABLE (grn_line_id integer, po_line_id integer, received numeric, covered numeric,
               unbilled numeric)
LANGUAGE sql STABLE AS $$
  SELECT f.id, f.po_line_id, f.received, f.covered, f.open_qty - f.covered
  FROM (
    SELECT o.id, o.po_line_id, o.received, o.open_qty,
           least(o.open_qty,
                 greatest(coalesce(a.quantity, 0)
                          - (sum(o.open_qty) OVER (PARTITION BY o.po_line_id
                                                   ORDER BY o.received_on, o.id) - o.open_qty),
                          0)) AS covered
    FROM (
      SELECT gl.id, gl.po_line_id, g.received_on, gl.quantity - r.returned AS received,
             -- Billed goods that went back are credited, not billed again: they count as billed.
             greatest(gl.quantity - r.returned
                      - greatest(d.billed - least(r.billed_all, d.billed_ever), 0)
                      + greatest(r.billed_all - d.billed_ever, 0), 0) AS open_qty
      FROM goods_receipt_lines gl
      JOIN goods_receipts g ON g.grn_no = gl.grn_no
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(sr.quantity), 0) AS returned,
               coalesce(sum(sr.billed_quantity), 0) AS billed_all
        FROM supplier_returns sr
        WHERE sr.grn_line_id = gl.id AND NOT sr.retain_stock AND sr.cancelled_at IS NULL
          AND (as_of IS NULL OR sr.returned_on <= as_of)
      ) r
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(il.quantity) FILTER (WHERE as_of IS NULL OR pi.accounting_date <= as_of),
                        0) AS billed,
               coalesce(sum(il.quantity), 0) AS billed_ever
        FROM purchase_invoice_lines il
        JOIN purchase_invoices pi ON pi.id = il.invoice_id
        WHERE il.grn_line_id = gl.id
      ) d
      WHERE (as_of IS NULL AND g.cancelled_at IS NULL)
         OR (g.received_on <= as_of
             AND (g.cancelled_at IS NULL OR g.cancelled_at::date > as_of))
    ) o
    LEFT JOIN LATERAL (
      SELECT greatest(
               coalesce((SELECT sum(il.quantity) FROM purchase_invoice_lines il
                         JOIN purchase_invoices pi ON pi.id = il.invoice_id
                         WHERE il.po_line_id = o.po_line_id
                           AND (as_of IS NULL OR pi.accounting_date <= as_of)), 0)
               - coalesce((SELECT sum(fu.quantity) FROM purchase_follow_ups fu
                           WHERE fu.po_line_id = o.po_line_id
                             AND fu.reason = 'billed_not_received' AND fu.cleared_at IS NOT NULL
                             AND (as_of IS NULL OR purchase_follow_up_settled_on(fu) <= as_of)),
                          0), 0) AS quantity
    ) a ON true
  ) f
$$;

-- What suppliers have billed ahead on each PO line, as at a day (null: now): `quantity` and what it
-- was billed at, and `waiting`, what of it has neither come nor been settled.
CREATE FUNCTION purchase_billed_ahead(as_of date)
RETURNS TABLE (po_line_id integer, quantity numeric, value numeric, waiting numeric)
LANGUAGE sql STABLE AS $$
  SELECT b.po_line_id, b.quantity, b.value, greatest(b.quantity - s.quantity - c.quantity, 0)
  FROM (
    SELECT il.po_line_id, sum(il.quantity) AS quantity, sum(il.value) AS value
    FROM purchase_invoice_lines il
    JOIN purchase_invoices pi ON pi.id = il.invoice_id
    WHERE il.po_line_id IS NOT NULL AND (as_of IS NULL OR pi.accounting_date <= as_of)
    GROUP BY il.po_line_id
  ) b
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(fu.quantity), 0) AS quantity FROM purchase_follow_ups fu
    WHERE fu.po_line_id = b.po_line_id AND fu.reason = 'billed_not_received'
      AND fu.cleared_at IS NOT NULL
      AND (as_of IS NULL OR purchase_follow_up_settled_on(fu) <= as_of)
  ) s
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(rb.covered), 0) AS quantity FROM purchase_receipt_billing(as_of) rb
    WHERE rb.po_line_id = b.po_line_id
  ) c
$$;

-- As it was, and a receipt billed ahead of its coming is on the invoices that did so.
CREATE OR REPLACE VIEW supplier_return_billing AS
  SELECT r.id AS return_id, l.invoice_id, l.invoice_no, l.nominal, o.quantity,
         round(l.value * o.quantity / l.quantity, 2) AS value
  FROM supplier_returns r
  JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(e.billed_quantity), 0) AS quantity FROM supplier_returns e
    WHERE e.grn_line_id = r.grn_line_id AND e.id < r.id AND e.cancelled_at IS NULL
  ) earlier
  CROSS JOIN LATERAL (
    SELECT il.invoice_id, pi.invoice_no, il.nominal, il.value, il.quantity,
           sum(il.quantity) OVER (ORDER BY il.po_line_id IS NOT NULL, il.id DESC) AS upto
    FROM purchase_invoice_lines il
    JOIN purchase_invoices pi ON pi.id = il.invoice_id
    WHERE (il.grn_line_id = r.grn_line_id OR il.po_line_id = gl.po_line_id) AND il.quantity > 0
  ) l
  CROSS JOIN LATERAL (
    SELECT least(l.upto, earlier.quantity + r.billed_quantity)
           - greatest(l.upto - l.quantity, earlier.quantity) AS quantity
  ) o
  WHERE r.billed_quantity > 0 AND r.cancelled_at IS NULL AND o.quantity > 0;

-- ⌘K finds a supplier invoice by the POs it bills ahead, too.
CREATE OR REPLACE VIEW search_supplier_invoice_docs AS
SELECT pi.id, 'supplier_invoice' AS kind, pi.id::text AS key, pi.invoice_no AS number,
       s.name AS title,
       concat_ws(' · ', 'PO ' || l.po_nos, nullif(pi.internal_ref, '')) AS subtitle,
       pi.supplier_code AS account_code, pi.status, pi.status = 'entered' AS is_open,
       pi.invoice_date AS doc_date, pi.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', pi.invoice_no, pi.internal_ref, s.code, s.name, l.po_nos))
         AS haystack
FROM purchase_invoices pi
JOIN suppliers s ON s.code = pi.supplier_code
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT coalesce(g.po_no, pol.po_no)::text, ', ') AS po_nos
  FROM purchase_invoice_lines il
  LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
  LEFT JOIN goods_receipts g ON g.grn_no = gl.grn_no
  LEFT JOIN purchase_order_lines pol ON pol.id = il.po_line_id
  WHERE il.invoice_id = pi.id
) l;

-- 3. Goods sent back are asked for once -----------------------------------------------------
-- Damaged, wrong and over-delivered goods ask the supplier for credit when they come in; sending
-- them back asks again. The return now settles the first request, and cancelling the return opens
-- it again.
ALTER TABLE purchase_follow_ups
  ADD COLUMN settled_by_return_id integer REFERENCES supplier_returns (id);
CREATE INDEX purchase_follow_ups_settled_by_return_idx
  ON purchase_follow_ups (settled_by_return_id) WHERE settled_by_return_id IS NOT NULL;
-- Of what went back, what the supplier had credited already: no credit is asked for it.
ALTER TABLE supplier_returns
  ADD COLUMN credited_quantity numeric(12, 2) NOT NULL DEFAULT 0 CHECK (credited_quantity >= 0);

-- Goods that went back before this: the requests their return replaced are settled by it. One for
-- more than went back stays open for the rest.
WITH sent_back AS (
  SELECT r.grn_line_id, sum(r.quantity) AS quantity, max(r.id) AS return_id
  FROM supplier_returns r WHERE r.cancelled_at IS NULL GROUP BY r.grn_line_id
), settled AS (
  SELECT f.id, f.quantity, b.return_id,
         least(f.quantity,
               greatest(b.quantity
                        - (SELECT coalesce(sum(c.quantity), 0) FROM purchase_follow_ups c
                           WHERE c.grn_line_id = f.grn_line_id AND c.reason = f.reason
                             AND c.cleared_at IS NOT NULL)
                        - (sum(f.quantity) OVER (PARTITION BY f.grn_line_id, f.reason
                                                 ORDER BY f.id) - f.quantity), 0)) AS gone
  FROM purchase_follow_ups f JOIN sent_back b ON b.grn_line_id = f.grn_line_id
  WHERE f.cleared_at IS NULL AND f.reason IN ('damaged', 'over_received', 'wrong_goods')
), part AS (
  INSERT INTO purchase_follow_ups (po_line_id, grn_line_id, reason, quantity, note, raised_at,
                                   raised_by, cleared_at, clear_note, settled_by_return_id)
  SELECT f.po_line_id, f.grn_line_id, f.reason, s.gone, f.note, f.raised_at, f.raised_by, now(),
         'Return ' || s.return_id, s.return_id
  FROM settled s JOIN purchase_follow_ups f ON f.id = s.id
  WHERE s.gone > 0 AND s.gone < s.quantity
)
UPDATE purchase_follow_ups f
SET quantity = CASE WHEN s.gone < s.quantity THEN f.quantity - s.gone ELSE f.quantity END,
    cleared_at = CASE WHEN s.gone >= s.quantity THEN now() END,
    clear_note = CASE WHEN s.gone >= s.quantity THEN 'Return ' || s.return_id ELSE '' END,
    settled_by_return_id = CASE WHEN s.gone >= s.quantity THEN s.return_id END
FROM settled s WHERE s.id = f.id AND s.gone > 0;

-- And the other way round: goods credited as damaged, wrong or over-delivered and then sent back
-- are not to be credited again.
WITH credited AS (
  SELECT f.grn_line_id, sum(f.quantity) AS quantity
  FROM purchase_follow_ups f
  WHERE f.reason IN ('damaged', 'over_received', 'wrong_goods')
    AND EXISTS (SELECT 1 FROM purchase_invoice_lines il WHERE il.follow_up_id = f.id)
  GROUP BY f.grn_line_id
), had AS (
  SELECT f.id, f.quantity, f.supplier_return_id,
         least(f.quantity,
               greatest(c.quantity - (sum(f.quantity) OVER (PARTITION BY f.grn_line_id
                                                            ORDER BY f.id) - f.quantity), 0)) AS had
  FROM purchase_follow_ups f JOIN credited c ON c.grn_line_id = f.grn_line_id
  WHERE f.reason = 'returned' AND f.cleared_at IS NULL AND f.supplier_return_id IS NOT NULL
), noted AS (
  UPDATE supplier_returns r SET credited_quantity = h.had
  FROM had h WHERE h.supplier_return_id = r.id AND h.had > 0
)
UPDATE purchase_follow_ups f
SET quantity = CASE WHEN h.had < h.quantity THEN f.quantity - h.had ELSE f.quantity END,
    cleared_at = CASE WHEN h.had >= h.quantity THEN now() END,
    clear_note = CASE WHEN h.had >= h.quantity THEN 'Already credited' ELSE '' END
FROM had h WHERE h.id = f.id AND h.had > 0;

-- A supplier is not asked for the rest of what was cancelled, or has come since.
UPDATE purchase_follow_ups f
SET cleared_at = now(),
    clear_note = CASE WHEN l.status = 'cancelled' THEN 'The line was cancelled'
                      WHEN l.received_qty >= l.quantity THEN 'The rest has come'
                      ELSE 'The line is open again' END
FROM purchase_order_lines l
WHERE l.id = f.po_line_id AND f.reason = 'short' AND f.cleared_at IS NULL
  AND (l.status <> 'complete' OR l.received_qty >= l.quantity);

-- 4. One quote request to several suppliers -------------------------------------------------
-- Requests asking several suppliers for the same thing share the first one's number, so their
-- answers can be compared. Null on a request sent to one supplier.
ALTER TABLE supplier_requests
  ADD COLUMN group_no integer REFERENCES supplier_requests (request_no);
CREATE INDEX supplier_requests_group_idx ON supplier_requests (group_no)
  WHERE group_no IS NOT NULL;
-- Board to be priced: its grade and sheet size, so the price can go on a PO.
ALTER TABLE supplier_request_items
  ADD COLUMN material_id integer REFERENCES materials (id),
  ADD COLUMN width_16ths integer CHECK (width_16ths > 0),
  ADD COLUMN length_16ths integer CHECK (length_16ths > 0),
  ADD CONSTRAINT supplier_request_items_board_check
    CHECK (num_nonnulls(material_id, width_16ths, length_16ths) IN (0, 3));
-- What the price is per, when it is not what the quantity is counted in: 5,000 sheets, priced per
-- MSF.
ALTER TABLE supplier_request_breaks ADD COLUMN price_unit_code text;
-- The request a PO was raised from.
ALTER TABLE purchase_orders
  ADD COLUMN supplier_request_no integer REFERENCES supplier_requests (request_no);
CREATE INDEX purchase_orders_supplier_request_idx ON purchase_orders (supplier_request_no)
  WHERE supplier_request_no IS NOT NULL;

-- ⌘K's copy of the POs, with the jobs they buy for.
SELECT search_refresh_purchase_order(ARRAY(SELECT po_no FROM purchase_orders));
