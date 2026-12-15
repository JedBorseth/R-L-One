-- Sundry (POPt001) and stocked-product (PCKt016) purchase orders: expense coding on sundry
-- lines, an exchange rate on foreign-currency POs, pack size and the supplier's own part
-- reference on bought-in lines, and a supplier price per bought-in product.

-- Local (CAD) value of one unit of the PO's currency. NULL: not known (or a CAD PO).
ALTER TABLE purchase_orders
  ADD COLUMN exchange_rate numeric(14, 6) CHECK (exchange_rate > 0);

ALTER TABLE purchase_order_lines
  -- OrderlineBOX `expdept` / `expcc` / `exp1`: accounting codes, kept as text because the
  -- ledger lives in QuickBooks.
  ADD COLUMN expense_department text NOT NULL DEFAULT '',
  ADD COLUMN expense_cost_centre text NOT NULL DEFAULT '',
  ADD COLUMN expense_nominal text NOT NULL DEFAULT '',
  -- OrderlineBOX `packsize` and `altspecref`.
  ADD COLUMN pack_size numeric(14, 2) CHECK (pack_size > 0),
  ADD COLUMN supplier_ref text NOT NULL DEFAULT '';

-- What a supplier charges for a bought-in product: a stocked-product PO line takes its price,
-- unit, pack size and reference from here when they are not given.
CREATE TABLE supplier_part_prices (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_code  text NOT NULL REFERENCES suppliers (code) ON UPDATE CASCADE,
  part_id        integer NOT NULL REFERENCES parts (id),
  price          numeric(14, 4) NOT NULL CHECK (price >= 0),
  unit_code      text NOT NULL DEFAULT 'EAC',
  unit_k         text GENERATED ALWAYS AS ('unit') STORED,
  pack_size      numeric(14, 2) CHECK (pack_size > 0),
  supplier_ref   text NOT NULL DEFAULT '',
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text REFERENCES auth_user (id),
  UNIQUE (supplier_code, part_id),
  FOREIGN KEY (unit_k, unit_code) REFERENCES reference_codes (kind, code)
);
CREATE INDEX supplier_part_prices_part_idx ON supplier_part_prices (part_id);
