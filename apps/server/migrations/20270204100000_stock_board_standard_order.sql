-- A stock sheet size's standard order (Trello card 66, "Stock sheets re-order: order by MSF,
-- show the price, a standard order"): the sheets RL usually orders of the size and who from.
-- Board stock shows it with its MSF and the supplier's price, and re-ordering the size starts
-- from it. Both columns are new and nullable, so every size keeps re-ordering as before.
--
-- standard_order_sheets: sheets in the standard order; NULL = no standard order.
-- standard_order_supplier_code: the supplier it goes to; NULL = the size's usual supplier (the
--   one it was last ordered from, else the cheapest).
ALTER TABLE parts
  ADD COLUMN standard_order_sheets integer CHECK (standard_order_sheets > 0),
  ADD COLUMN standard_order_supplier_code text REFERENCES suppliers (code) ON UPDATE CASCADE;
