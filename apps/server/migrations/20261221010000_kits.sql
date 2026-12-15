-- Kits: a product sold as one item and made of several components (a box with its
-- partitions and pads, or several boxes packed together). Go-live questionnaire S6.
--
-- A kit is a spec whose version lists component specs with a quantity per kit. Ordering it
-- raises the kit's own job (the order line's job: gathering the components and any hand
-- assembly on its route) and one job per component still to make, numbered from the stock
-- job series and tied to the kit job. Free component stock can be allocated to the kit job
-- instead of making new. Assembling books the kits to stock, issuing the components to the
-- kit job; the kit line is then despatched and invoiced as one item.
-- See docs/orderline-departures.md ("Kits").

CREATE TABLE spec_components (
  spec_version_id    integer NOT NULL REFERENCES spec_versions (id) ON DELETE CASCADE,
  seq                integer NOT NULL CHECK (seq > 0),
  -- The component's spec: its latest version is made or taken from stock when the kit is
  -- ordered.
  component_spec_id  integer NOT NULL REFERENCES specs (id),
  qty_per_kit        numeric(12, 3) NOT NULL CHECK (qty_per_kit > 0),
  notes              text NOT NULL DEFAULT '',
  PRIMARY KEY (spec_version_id, seq),
  UNIQUE (spec_version_id, component_spec_id)
);
CREATE INDEX spec_components_component_idx ON spec_components (component_spec_id);

-- What a kit job needs, frozen when the kit is ordered: the component part (spec version)
-- and how many go in each kit.
CREATE TABLE kit_job_components (
  kit_wo_no    integer NOT NULL REFERENCES works_orders (wo_no),
  seq          integer NOT NULL CHECK (seq > 0),
  part_id      integer NOT NULL REFERENCES parts (id),
  qty_per_kit  numeric(12, 3) NOT NULL CHECK (qty_per_kit > 0),
  PRIMARY KEY (kit_wo_no, seq),
  UNIQUE (kit_wo_no, part_id)
);

-- A component job points at its kit job. `unit_cost` is the standard cost per unit its stock
-- is booked at when it has no order line to take a cost price from.
ALTER TABLE works_orders
  ADD COLUMN kit_wo_no integer REFERENCES works_orders (wo_no),
  ADD COLUMN unit_cost numeric(14, 4) CHECK (unit_cost >= 0);
CREATE INDEX works_orders_kit_idx ON works_orders (kit_wo_no) WHERE kit_wo_no IS NOT NULL;

-- Hand assembly is booked as a crew (P10): kits done and how many people were on the crew,
-- not hours per operator. A crew booking names its crew size where other bookings name their
-- operator (P5), so the operator rule from booking_rules also accepts a crew size.
ALTER TABLE production_bookings
  ADD COLUMN crew_size integer CHECK (crew_size > 0);
ALTER TABLE production_bookings DROP CONSTRAINT production_bookings_operator_check;
ALTER TABLE production_bookings
  ADD CONSTRAINT production_bookings_operator_check
  CHECK (operator_code IS NOT NULL OR crew_size IS NOT NULL OR corrects_id IS NOT NULL) NOT VALID;
