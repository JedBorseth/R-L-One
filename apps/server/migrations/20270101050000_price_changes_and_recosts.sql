-- Bulk price changes, spec recosts and spec deletions (OrderlineBOX PCKs010, PCKs008,
-- PCKm007 Recost, WIPm002 recostspecs, PCKm001 price history, PCKs004). Every bulk change
-- keeps who made it, when, why, and the values it replaced.

-- A supplier's purchase prices changed together by a % or an amount per MSF (PCKs010).
CREATE TABLE supplier_price_changes (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_code  text NOT NULL REFERENCES suppliers (code),
  -- 'pct': each band's price × (1 + value / 100); 'amount': plus value per MSF.
  method         text NOT NULL CHECK (method IN ('pct', 'amount')),
  value          numeric(12, 4) NOT NULL,
  rounding       text NOT NULL CHECK (rounding IN ('none', 'nearest', 'up', 'down')),
  -- Only grades containing this text (case ignored); '' for every grade.
  grade_filter   text NOT NULL DEFAULT '',
  flute_code     text,
  reason         text NOT NULL CHECK (reason <> ''),
  created_by     text REFERENCES auth_user (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Every replacement of a supplier material's price bands (PCKm001): one by one from the
-- materials screen or many at once by a supplier price change.
CREATE TABLE supplier_material_price_history (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_material_id  integer REFERENCES supplier_materials (id) ON DELETE SET NULL,
  -- Kept so the history still reads after the supplier material is deleted.
  supplier_code         text NOT NULL,
  grade                 text NOT NULL,
  change_id             integer REFERENCES supplier_price_changes (id),
  old_bands             jsonb NOT NULL,
  new_bands             jsonb NOT NULL,
  reason                text NOT NULL DEFAULT '',
  changed_by            text REFERENCES auth_user (id),
  changed_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_material_price_history_sm_idx
  ON supplier_material_price_history (supplier_material_id, changed_at DESC);
CREATE INDEX supplier_material_price_history_supplier_idx
  ON supplier_material_price_history (supplier_code, changed_at DESC);

-- A recost of many specs on the quote engine from today's price books, quoting rates and FX
-- (PCKs008, PCKm007 Recost, WIPm002 recostspecs).
CREATE TABLE spec_recosts (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- What picked the specs: { machineCode?, stockBoardPartId?, customerCode? } and a label.
  scope       jsonb NOT NULL DEFAULT '{}',
  scope_label text NOT NULL DEFAULT '',
  reason      text NOT NULL CHECK (reason <> ''),
  created_by  text REFERENCES auth_user (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Each break a recost changed: cost and price before and after.
CREATE TABLE spec_recost_lines (
  recost_id           integer NOT NULL REFERENCES spec_recosts (id) ON DELETE CASCADE,
  spec_version_id     integer REFERENCES spec_versions (id) ON DELETE SET NULL,
  item_no             text NOT NULL,
  version_no          integer NOT NULL,
  customer_code       text NOT NULL,
  quantity            integer NOT NULL CHECK (quantity > 0),
  old_cost_per_1000   numeric(14, 4),
  new_cost_per_1000   numeric(14, 4),
  old_price_each      numeric(14, 4),
  new_price_each      numeric(14, 4),
  price_fixed         boolean NOT NULL DEFAULT false
);
CREATE INDEX spec_recost_lines_recost_idx ON spec_recost_lines (recost_id);

-- Specs deleted for good (PCKs004): what they were, kept after the rows are gone.
CREATE TABLE spec_deletions (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_no        text NOT NULL,
  customer_code  text NOT NULL,
  description    text NOT NULL DEFAULT '',
  versions       integer NOT NULL,
  -- Every version's row with its breaks, route and charges, as JSON.
  snapshot       jsonb NOT NULL,
  reason         text NOT NULL CHECK (reason <> ''),
  deleted_by     text REFERENCES auth_user (id),
  deleted_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX spec_deletions_at_idx ON spec_deletions (deleted_at DESC);

SELECT track_live_changes();
