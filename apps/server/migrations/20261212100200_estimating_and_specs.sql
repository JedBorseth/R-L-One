-- Estimating master data (flutes, styles, board materials and prices, machines, calendars),
-- specifications with versions, and parts (anything that can be stocked).
--
-- Dimensions are integer sixteenths of an inch (OrderlineBOX works in 1/16" steps), so
-- 18 5/16" is stored as 293. Board areas are ft²; board prices are per 1000 ft² (MSF).

CREATE TABLE flutes (
  code              text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{1,6}$'),
  description       text NOT NULL DEFAULT '',
  glue_flap_16ths   integer NOT NULL DEFAULT 0 CHECK (glue_flap_16ths >= 0),
  thickness_16ths   integer NOT NULL DEFAULT 0 CHECK (thickness_16ths >= 0),
  stack_height      integer NOT NULL DEFAULT 0 CHECK (stack_height >= 0),
  active            boolean NOT NULL DEFAULT true
);

CREATE TABLE machines (
  code                    text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{1,6}$'),
  description             text NOT NULL DEFAULT '',
  operation_code          text,
  operation_k             text GENERATED ALWAYS AS ('operation_code') STORED,
  cost_centre_code        text,
  cost_centre_k           text GENERATED ALWAYS AS ('cost_centre') STORED,
  operators               integer NOT NULL DEFAULT 1 CHECK (operators >= 0),
  run_speed               numeric(12, 2) NOT NULL DEFAULT 0 CHECK (run_speed >= 0), -- blanks per hour
  setup_minutes           integer NOT NULL DEFAULT 0 CHECK (setup_minutes >= 0),
  hours_per_day           numeric(5, 2) NOT NULL DEFAULT 8,
  labour_rate             numeric(12, 2) NOT NULL DEFAULT 0,  -- per hour
  variable_rate           numeric(12, 2) NOT NULL DEFAULT 0,
  fixed_rate              numeric(12, 2) NOT NULL DEFAULT 0,
  min_order_qty           integer NOT NULL DEFAULT 0,
  min_order_penalty       numeric(12, 2) NOT NULL DEFAULT 0,
  board_waste_pct         numeric(6, 2) NOT NULL DEFAULT 0,
  -- Subset of: die_cutter, slotter, slitter, gluer, stitcher, printer, case_maker, assembler
  capabilities            text[] NOT NULL DEFAULT '{}',
  planning_resource_code  text REFERENCES machines (code),
  is_planning_resource    boolean NOT NULL DEFAULT false,
  planning_seq            integer NOT NULL DEFAULT 0,
  active                  boolean NOT NULL DEFAULT true,
  FOREIGN KEY (operation_k, operation_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (cost_centre_k, cost_centre_code) REFERENCES reference_codes (kind, code)
);

-- Working hours per day: machine_code NULL is the plant calendar, a machine row overrides it.
-- A day with no row is a normal working day (machine hours_per_day); 0 hours means closed.
CREATE TABLE calendar_days (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_code  text REFERENCES machines (code),
  day           date NOT NULL,
  hours         numeric(5, 2) NOT NULL CHECK (hours >= 0 AND hours <= 24),
  note          text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX calendar_days_unique_idx ON calendar_days (coalesce(machine_code, ''), day);

-- A box style for one flute. Formulas (blank size from L x W x D) arrive with the costing
-- engine; Phase 1 keeps the header, flags and the standard route.
CREATE TABLE styles (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  style_no           text NOT NULL CHECK (style_no ~ '^[A-Z0-9]{1,10}$'),
  flute_code         text NOT NULL REFERENCES flutes (code),
  description        text NOT NULL DEFAULT '',
  flap_required      boolean NOT NULL DEFAULT false,
  two_dimensional    boolean NOT NULL DEFAULT false,
  manual_dimensions  boolean NOT NULL DEFAULT false,
  non_corrugated     boolean NOT NULL DEFAULT false,
  min_job_value      numeric(12, 2) NOT NULL DEFAULT 0,
  live               boolean NOT NULL DEFAULT true,
  UNIQUE (style_no, flute_code)
);

CREATE TABLE style_route_ops (
  style_id                integer NOT NULL REFERENCES styles (id) ON DELETE CASCADE,
  seq                     integer NOT NULL CHECK (seq > 0),
  machine_code            text NOT NULL REFERENCES machines (code),
  operation_code          text,
  operation_k             text GENERATED ALWAYS AS ('operation_code') STORED,
  setup_minutes           integer NOT NULL DEFAULT 0 CHECK (setup_minutes >= 0),
  run_speed               numeric(12, 2) NOT NULL DEFAULT 0 CHECK (run_speed >= 0),
  operators               integer NOT NULL DEFAULT 1 CHECK (operators >= 0),
  PRIMARY KEY (style_id, seq),
  FOREIGN KEY (operation_k, operation_code) REFERENCES reference_codes (kind, code)
);

-- A board grade, e.g. "ECT 32 B".
CREATE TABLE materials (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grade         text NOT NULL UNIQUE CHECK (grade <> ''),
  flute_code    text REFERENCES flutes (code),
  description   text NOT NULL DEFAULT '',
  lbs_per_msf   numeric(10, 3) NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true
);

-- A grade as one supplier sells it, with up to 10 area price bands.
CREATE TABLE supplier_materials (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  material_id     integer NOT NULL REFERENCES materials (id),
  supplier_code   text NOT NULL REFERENCES suppliers (code),
  supplier_ref    text NOT NULL DEFAULT '',
  currency_code   text NOT NULL DEFAULT 'CAD',
  currency_k      text GENERATED ALWAYS AS ('currency') STORED,
  transport_cost  numeric(12, 4) NOT NULL DEFAULT 0,
  active          boolean NOT NULL DEFAULT true,
  UNIQUE (material_id, supplier_code),
  FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code)
);

CREATE TABLE supplier_material_price_bands (
  supplier_material_id  integer NOT NULL REFERENCES supplier_materials (id) ON DELETE CASCADE,
  band_no               integer NOT NULL CHECK (band_no BETWEEN 1 AND 10),
  from_ft2              numeric(12, 2) NOT NULL CHECK (from_ft2 >= 0),
  to_ft2                numeric(12, 2) NOT NULL CHECK (to_ft2 >= from_ft2),
  price_per_msf         numeric(12, 4) NOT NULL CHECK (price_per_msf >= 0),
  PRIMARY KEY (supplier_material_id, band_no)
);

-- Specifications: one spec number per product design; every change worth keeping raises a
-- version. The latest version is the one new orders use.
CREATE TABLE specs (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_no         integer NOT NULL UNIQUE,
  customer_code   text NOT NULL REFERENCES customers (code),
  latest_version  integer NOT NULL DEFAULT 1,
  archived        boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX specs_customer_idx ON specs (customer_code);

ALTER TABLE crm_tasks ADD COLUMN spec_id integer REFERENCES specs (id);

CREATE TABLE spec_versions (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id               integer NOT NULL REFERENCES specs (id),
  version_no            integer NOT NULL CHECK (version_no > 0),
  status                text NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'unapproved', 'approved', 'live', 'dead')),
  lost_reason_code      text,
  lost_reason_k         text GENERATED ALWAYS AS ('lost_reason') STORED,
  customer_ref          text NOT NULL DEFAULT '',
  alt_ref               text NOT NULL DEFAULT '',
  description           text NOT NULL DEFAULT '',
  classification_code   text,
  classification_k      text GENERATED ALWAYS AS ('classification') STORED,
  delivery_address_id   integer REFERENCES delivery_addresses (id),
  contact_id            integer REFERENCES contacts (id),
  style_id              integer REFERENCES styles (id),
  length_16ths          integer NOT NULL DEFAULT 0 CHECK (length_16ths >= 0),
  width_16ths           integer NOT NULL DEFAULT 0 CHECK (width_16ths >= 0),
  depth_16ths           integer NOT NULL DEFAULT 0 CHECK (depth_16ths >= 0),
  joint                 text NOT NULL DEFAULT 'internal'
                          CHECK (joint IN ('internal', 'external', 'both', 'none')),
  closure               text NOT NULL DEFAULT 'none'
                          CHECK (closure IN ('none', 'stitch', 'glue', 'stitch_and_glue', 'either', 'tape', 'hot_glue')),
  glue_flap_16ths       integer NOT NULL DEFAULT 0 CHECK (glue_flap_16ths >= 0),
  number_out_deckle     integer NOT NULL DEFAULT 1 CHECK (number_out_deckle > 0),
  number_out_chop       integer NOT NULL DEFAULT 1 CHECK (number_out_chop > 0),
  die_cut               boolean NOT NULL DEFAULT false,
  die_ref               text NOT NULL DEFAULT '',
  trim_deckle_16ths     integer NOT NULL DEFAULT 0 CHECK (trim_deckle_16ths >= 0),
  trim_chop_16ths       integer NOT NULL DEFAULT 0 CHECK (trim_chop_16ths >= 0),
  -- Board: a mill grade from a supplier, or a stock board part (FK added below).
  supplier_material_id  integer REFERENCES supplier_materials (id),
  stock_board_part_id   integer,
  -- Blank size. Entered by hand until the style formula engine exists.
  blank_width_16ths     integer NOT NULL DEFAULT 0 CHECK (blank_width_16ths >= 0),
  blank_length_16ths    integer NOT NULL DEFAULT 0 CHECK (blank_length_16ths >= 0),
  printed               boolean NOT NULL DEFAULT false,
  print_method          text CHECK (print_method IN ('flexo', 'screen', 'litho', 'digital', 'stamped')),
  print_ref             text NOT NULL DEFAULT '',
  colours               text[] NOT NULL DEFAULT '{}' CHECK (cardinality(colours) <= 5),
  pallet_type_code      text,
  pallet_type_k         text GENERATED ALWAYS AS ('pallet_type') STORED,
  pallet_qty            integer NOT NULL DEFAULT 0 CHECK (pallet_qty >= 0),
  bundled               boolean NOT NULL DEFAULT false,
  bundle_qty            integer NOT NULL DEFAULT 0 CHECK (bundle_qty >= 0),
  bought_in             boolean NOT NULL DEFAULT false,
  bought_in_type        text CHECK (bought_in_type IN ('receive_to_stock', 'supplier_despatch')),
  price_unit_code       text NOT NULL DEFAULT 'EAC',
  price_unit_k          text GENERATED ALWAYS AS ('unit') STORED,
  job_notes             text NOT NULL DEFAULT '',
  special_requirements  text NOT NULL DEFAULT '',
  external_notes        text NOT NULL DEFAULT '',
  version_reason        text NOT NULL DEFAULT '',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (spec_id, version_no),
  FOREIGN KEY (lost_reason_k, lost_reason_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (classification_k, classification_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (pallet_type_k, pallet_type_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (price_unit_k, price_unit_code) REFERENCES reference_codes (kind, code)
);

-- Up to 10 quantity breaks. Cost columns are a snapshot (entered by hand until the costing
-- engine exists); price_each is the approved selling price per price unit.
CREATE TABLE spec_qty_breaks (
  spec_version_id      integer NOT NULL REFERENCES spec_versions (id) ON DELETE CASCADE,
  seq                  integer NOT NULL CHECK (seq BETWEEN 1 AND 10),
  quantity             integer NOT NULL CHECK (quantity > 0),
  total_cost_per_1000  numeric(14, 4),
  markup_pct           numeric(8, 2),
  price_each           numeric(14, 4) CHECK (price_each >= 0),
  price_fixed          boolean NOT NULL DEFAULT false,
  PRIMARY KEY (spec_version_id, seq)
);

-- The spec's process route; copied to every new works order.
CREATE TABLE spec_route_ops (
  spec_version_id        integer NOT NULL REFERENCES spec_versions (id) ON DELETE CASCADE,
  seq                    integer NOT NULL CHECK (seq > 0),
  machine_code           text NOT NULL REFERENCES machines (code),
  operation_code         text,
  operation_k            text GENERATED ALWAYS AS ('operation_code') STORED,
  setup_minutes          integer NOT NULL DEFAULT 0 CHECK (setup_minutes >= 0),
  run_speed              numeric(12, 2) NOT NULL DEFAULT 0 CHECK (run_speed >= 0),
  operators              integer NOT NULL DEFAULT 1 CHECK (operators >= 0),
  outside_process_code   text,
  outside_process_k      text GENERATED ALWAYS AS ('outside_process') STORED,
  PRIMARY KEY (spec_version_id, seq),
  FOREIGN KEY (operation_k, operation_code) REFERENCES reference_codes (kind, code),
  FOREIGN KEY (outside_process_k, outside_process_code) REFERENCES reference_codes (kind, code)
);

-- Additional charges (steel die, print plate, packing, ...). A LOT charge is a fixed sum
-- per order; a per-unit charge multiplies by quantity.
CREATE TABLE spec_charges (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_version_id  integer NOT NULL REFERENCES spec_versions (id) ON DELETE CASCADE,
  description      text NOT NULL CHECK (description <> ''),
  unit_code        text NOT NULL DEFAULT 'LOT',
  unit_k           text GENERATED ALWAYS AS ('unit') STORED,
  price            numeric(14, 4) NOT NULL CHECK (price >= 0),
  FOREIGN KEY (unit_k, unit_code) REFERENCES reference_codes (kind, code)
);

CREATE TABLE spec_samples (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  spec_id        integer NOT NULL REFERENCES specs (id),
  sample_no      integer NOT NULL CHECK (sample_no > 0),
  version_no     integer NOT NULL,
  requested_by   text NOT NULL DEFAULT '',
  requested_on   date NOT NULL,
  due_on         date,
  quantity       integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  notes          text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  replied_by     text NOT NULL DEFAULT '',
  replied_on     date,
  reply_notes    text NOT NULL DEFAULT '',
  UNIQUE (spec_id, sample_no)
);

-- Anything that can be stocked or ordered: a finished spec version (part_no "200257.001",
-- created with its first order), a board size ("ECT 32 B-0768x1280"), or another item.
CREATE TABLE parts (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_no          text NOT NULL UNIQUE CHECK (part_no <> ''),
  kind             text NOT NULL CHECK (kind IN ('finished', 'board', 'other')),
  description      text NOT NULL DEFAULT '',
  spec_version_id  integer UNIQUE REFERENCES spec_versions (id),
  customer_code    text REFERENCES customers (code),
  material_id      integer REFERENCES materials (id),
  deckle_16ths     integer CHECK (deckle_16ths > 0),
  chop_16ths       integer CHECK (chop_16ths > 0),
  unit_code        text NOT NULL DEFAULT 'EAC',
  unit_k           text GENERATED ALWAYS AS ('unit') STORED,
  is_stock_board   boolean NOT NULL DEFAULT false,
  sheet_cost       numeric(14, 4) NOT NULL DEFAULT 0,
  min_stock        numeric(14, 2) NOT NULL DEFAULT 0,
  reorder_level    numeric(14, 2) NOT NULL DEFAULT 0,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (unit_k, unit_code) REFERENCES reference_codes (kind, code),
  CHECK (kind <> 'finished' OR spec_version_id IS NOT NULL),
  CHECK (kind <> 'board' OR (material_id IS NOT NULL AND deckle_16ths IS NOT NULL AND chop_16ths IS NOT NULL))
);

ALTER TABLE spec_versions
  ADD FOREIGN KEY (stock_board_part_id) REFERENCES parts (id);

-- A customer's price list for a part: quantity bands with a price each, and a history of
-- every change. Repeat orders take their price from here.
CREATE TABLE customer_prices (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_code     text NOT NULL REFERENCES customers (code),
  part_id           integer NOT NULL REFERENCES parts (id),
  customer_part_no  text NOT NULL DEFAULT '',
  description       text NOT NULL DEFAULT '',
  currency_code     text NOT NULL DEFAULT 'CAD',
  currency_k        text GENERATED ALWAYS AS ('currency') STORED,
  live              boolean NOT NULL DEFAULT true,
  UNIQUE (customer_code, part_id, customer_part_no),
  FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code)
);

CREATE TABLE customer_price_bands (
  customer_price_id  integer NOT NULL REFERENCES customer_prices (id) ON DELETE CASCADE,
  from_qty           integer NOT NULL CHECK (from_qty >= 0),
  price_each         numeric(14, 4) NOT NULL CHECK (price_each >= 0),
  PRIMARY KEY (customer_price_id, from_qty)
);

CREATE TABLE customer_price_history (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_price_id  integer NOT NULL REFERENCES customer_prices (id) ON DELETE CASCADE,
  changed_at         timestamptz NOT NULL DEFAULT now(),
  from_qty           integer NOT NULL,
  old_price          numeric(14, 4),
  new_price          numeric(14, 4),
  reason             text NOT NULL DEFAULT ''
);
