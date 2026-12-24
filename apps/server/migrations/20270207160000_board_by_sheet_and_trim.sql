-- Board by the sheet, traced by PO, and trim at $0 (Trello #98 "Receive and track board by
-- total sheets" and #100 "Reuse trim at $0"). docs/departures.md, "Board is tracked by the
-- sheet, by PO" and "Trim is reused at $0".
--
-- Board stock stays in `pallets`, but a board row is now a lot: the sheets of one receipt,
-- with the PO number from the supplier's load tag. Staff see one total per sheet size and
-- the sheets left per PO behind it; nobody picks, moves or splits a board pallet. Nothing
-- here changes a quantity: existing board pallets keep their sheets and become lots of the PO
-- they were received on, or "PO unknown" (po_ref NULL) when there is none.

ALTER TABLE pallets ADD COLUMN po_ref text CHECK (po_ref IS NULL OR btrim(po_ref) <> '');
COMMENT ON COLUMN pallets.po_ref IS
  'Board and trim lots: the board PO number on the supplier''s load tag (for trim, the PO the '
  'sheets were first bought on). NULL = PO unknown. Not used for finished goods.';

UPDATE pallets pa
SET po_ref = pol.po_no::text
FROM goods_receipt_lines gl
JOIN purchase_order_lines pol ON pol.id = gl.po_line_id
JOIN parts p ON p.id = pol.part_id
WHERE gl.id = pa.source_grn_line_id
  AND p.kind = 'board';

CREATE INDEX pallets_po_ref_idx ON pallets (po_ref) WHERE po_ref IS NOT NULL;

-- A finished pallet split in two (`splitPallet`): the new pallet points at the pallet first
-- split (the root, for a split of a split), so it keeps that pallet's job and overrun mark.
ALTER TABLE pallets ADD COLUMN split_from integer REFERENCES pallets (id);

-- Trim parts Move to trim keeps by size and grade. Trim parts made before (the generic trim
-- part) stay as they are, but are not offered for new trim.
ALTER TABLE parts ADD COLUMN trim_tracked boolean NOT NULL DEFAULT false;
ALTER TABLE parts ADD CONSTRAINT parts_trim_tracked_check CHECK (NOT trim_tracked OR is_trim);

-- The trim cut-off: a lot is tracked from this many sheets of one size and grade, and (when
-- set) from this sheet size up, either way round. Staff change them on Board stock › Trim.
ALTER TABLE company_settings
  ADD COLUMN trim_min_sheets integer NOT NULL DEFAULT 50 CHECK (trim_min_sheets >= 1),
  ADD COLUMN trim_min_width_16ths integer CHECK (trim_min_width_16ths > 0),
  ADD COLUMN trim_min_length_16ths integer CHECK (trim_min_length_16ths > 0);

-- A `trim` movement: sheets moved into trim stock at $0, or stock board taken out to be
-- trimmed (a write-off). Not a material return, so the job the board was bought for keeps
-- its cost.
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type IN (
  'goods_receipt', 'production_receipt', 'despatch_issue', 'material_issue',
  'material_return', 'adjustment', 'transfer_out', 'transfer_in',
  'supplier_return', 'allocation', 'stocktake', 'customer_return', 'warehouse_use', 'trim'));

-- Each Move to trim: where the sheets came from (a job's leftovers, or stock board written
-- off) and the trim lot they made.
CREATE TABLE trim_moves (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source           text NOT NULL CHECK (source IN ('job', 'stock')),
  -- Leftovers of this job: it keeps the board's full cost.
  from_wo_no       integer REFERENCES works_orders (wo_no),
  -- Stock board taken out to trim, and its cost written off.
  from_part_id     integer REFERENCES parts (id),
  from_quantity    numeric(14, 2) NOT NULL DEFAULT 0 CHECK (from_quantity >= 0),
  part_id          integer NOT NULL REFERENCES parts (id),
  pallet_id        integer NOT NULL REFERENCES pallets (id),
  quantity         numeric(14, 2) NOT NULL CHECK (quantity > 0),
  po_ref           text,
  write_off_value  numeric(14, 2) NOT NULL DEFAULT 0 CHECK (write_off_value >= 0),
  reason           text NOT NULL DEFAULT '',
  -- Moved below the cut-off or minimum size, after the warning.
  below_cut_off    boolean NOT NULL DEFAULT false,
  created_by       text REFERENCES auth_user (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (source <> 'job' OR from_wo_no IS NOT NULL),
  CHECK (source <> 'stock' OR (from_part_id IS NOT NULL AND btrim(reason) <> ''))
);
CREATE INDEX trim_moves_po_idx ON trim_moves (po_ref) WHERE po_ref IS NOT NULL;
CREATE INDEX trim_moves_wo_idx ON trim_moves (from_wo_no) WHERE from_wo_no IS NOT NULL;

-- Rack trim: small lots that are never counted. A job that used some says so, with the PO
-- from the load tag (NULL = unknown), for recall tracing. No stock moves and no cost.
CREATE TABLE job_rack_trim (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wo_no       integer NOT NULL REFERENCES works_orders (wo_no),
  po_ref      text CHECK (po_ref IS NULL OR btrim(po_ref) <> ''),
  note        text NOT NULL DEFAULT '',
  created_by  text REFERENCES auth_user (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX job_rack_trim_po_idx ON job_rack_trim (wo_no, coalesce(po_ref, ''));
CREATE INDEX job_rack_trim_ref_idx ON job_rack_trim (po_ref) WHERE po_ref IS NOT NULL;

SELECT track_live_changes();
