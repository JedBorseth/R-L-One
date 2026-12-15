-- Invoice corrections (docs/quote-to-invoice-gaps.md 6.4, 6.8).
--
-- Each invoice line keeps the sales order it bills and the customer's PO for it, so one
-- despatch of several orders invoices each line with its own order and PO. Existing lines
-- take them from the order line (or the order charge) they bill; lines with neither (manual
-- invoices) keep no order and an empty PO.
ALTER TABLE invoice_lines
  ADD COLUMN sales_order_no integer REFERENCES sales_orders (order_no),
  ADD COLUMN customer_po text NOT NULL DEFAULT '';

UPDATE invoice_lines il
SET sales_order_no = sol.order_no,
    customer_po = coalesce(nullif(sol.customer_po, ''), so.customer_po, '')
FROM sales_order_lines sol
JOIN sales_orders so ON so.order_no = sol.order_no
WHERE il.sales_order_line_id = sol.id;

UPDATE invoice_lines il
SET sales_order_no = so.order_no, customer_po = so.customer_po
FROM sales_order_charges ch
JOIN sales_orders so ON so.order_no = ch.order_no
WHERE il.sales_order_charge_id = ch.id AND il.sales_order_no IS NULL;

-- How customers pay RL Packaging (bank transfer details, cheques payable to), printed on
-- invoices under "Remit to" with the company's address. Empty prints the address alone.
ALTER TABLE company_settings
  ADD COLUMN payment_instructions text NOT NULL DEFAULT '';
