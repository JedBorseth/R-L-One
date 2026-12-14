-- A laminated box: an inner sleeve glued to the back of the outer's body. The sleeve has no
-- sizes of its own: it is always cut to the outer's blank length and cross scores and as
-- tall as the outer's depth, so the two line up. Only its board is kept (bought for the job
-- or cut from a stock sheet, like the outer's).
ALTER TABLE spec_versions
  ADD COLUMN inner_sleeve boolean NOT NULL DEFAULT false,
  ADD COLUMN inner_supplier_material_id integer REFERENCES supplier_materials (id),
  ADD COLUMN inner_stock_board_part_id integer REFERENCES parts (id);

-- Which piece a route step makes: the outer box, or the inner sleeve before lamination.
ALTER TABLE spec_route_ops
  ADD COLUMN piece text NOT NULL DEFAULT 'outer' CHECK (piece IN ('outer', 'inner'));

ALTER TABLE job_operations
  ADD COLUMN piece text NOT NULL DEFAULT 'outer' CHECK (piece IN ('outer', 'inner'));
