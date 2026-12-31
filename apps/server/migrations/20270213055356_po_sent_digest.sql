-- A purchase order changed after it was marked as sent says so, as acknowledgements do: each
-- send keeps a digest of what the PO asked for, compared with what it asks for now. Left out
-- because they are ours and not the supplier's: the job a line is for, what has been received,
-- expected dates and tool numbers given when a tool arrives.
CREATE FUNCTION purchase_order_digest(p_po_no integer) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT md5(concat_ws('|',
    'to ' || po.supplier_code, 'at ' || coalesce(po.supplier_address_id::text, ''),
    'deliver ' || po.deliver_to, 'site ' || coalesce(po.customer_delivery_address_id::text, ''),
    'dated ' || po.order_date, 'in ' || po.currency_code, 'notes ' || po.notes,
    (SELECT coalesce(string_agg(concat_ws(';', l.line_no, 'part ' || l.part_id, l.description,
                                          'qty ' || trim_scale(l.quantity), l.unit_code,
                                          'price ' || trim_scale(l.price), l.price_basis,
                                          'less ' || trim_scale(l.discount_pct),
                                          'due ' || l.due_on,
                                          'pack ' || trim_scale(l.pack_size),
                                          'ref ' || l.supplier_ref,
                                          'scores ' || l.mill_scores_16ths::text,
                                          l.tooling_kind, l.tooling_die_type,
                                          l.tooling_colours::text, 'repair ' || l.tooling_repair,
                                          'up ' || l.tooling_number_up,
                                          'size ' || l.tooling_width_16ths || 'x'
                                            || l.tooling_length_16ths,
                                          'sheet ' || l.tooling_sheet_width_16ths || 'x'
                                            || l.tooling_sheet_length_16ths,
                                          'board ' || l.tooling_board),
                                '/' ORDER BY l.line_no), '')
     FROM purchase_order_lines l
     WHERE l.po_no = po.po_no AND l.status <> 'cancelled'),
    (SELECT coalesce(string_agg(concat_ws(';', c.charge_type, c.description, trim_scale(c.value)),
                                '/' ORDER BY c.id), '')
     FROM purchase_order_charges c
     WHERE c.po_no = po.po_no)))
  FROM purchase_orders po
  WHERE po.po_no = p_po_no
$$;

ALTER TABLE purchase_order_sends ADD COLUMN digest text;

-- Sends made before this: a PO still locked, or never unlocked since, is as it was sent. One
-- unlocked since may have been changed, and nothing kept what was sent: it is left empty, which
-- reads as changed, so somebody looks.
UPDATE purchase_order_sends ps SET digest = purchase_order_digest(ps.po_no)
FROM purchase_orders po
WHERE po.po_no = ps.po_no AND (po.unlocked_at IS NULL OR po.unlocked_at <= ps.sent_at);
