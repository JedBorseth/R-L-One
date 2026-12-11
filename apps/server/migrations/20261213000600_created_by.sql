-- Who created each document: the signed-in member of staff (auth_user.id).
--
-- OrderlineBOX records an originator on a few documents as free text and keeps no general
-- record of who did what. RL One stamps the user on every document and stock or production
-- record it writes. Rows written before this migration have NULL. Users are disabled rather
-- than deleted, so the references hold. See docs/orderline-departures.md ("People are users").

ALTER TABLE customers ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE suppliers ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE specs ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE spec_versions ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE customer_price_history ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE crm_tasks ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE customer_activities ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE sales_orders ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE sales_order_lines ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE works_orders ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE production_bookings ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE material_issues ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE job_receipts ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE purchase_orders ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE goods_receipts ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE stock_movements ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE despatch_notes ADD COLUMN created_by text REFERENCES auth_user (id);
ALTER TABLE invoices ADD COLUMN created_by text REFERENCES auth_user (id);
