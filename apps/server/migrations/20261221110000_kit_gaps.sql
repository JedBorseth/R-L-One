-- Kits: bought-in components, the "make every component new" choice, what an order line
-- amendment did to a kit's components, and a crew lead on every assembly booking. Go-live
-- questionnaire S1, S2, S6, P5 and P10 (2026-12-14). See docs/orderline-departures.md ("Kits").

-- A component is another spec or a bought-in part (`parts.kind` 'other'), with the supplier it
-- usually comes from and what one costs. Ordering the kit proposes a PO line for it, not a job.
ALTER TABLE spec_components
  ALTER COLUMN component_spec_id DROP NOT NULL,
  ADD COLUMN component_part_id integer REFERENCES parts (id),
  ADD COLUMN supplier_code text REFERENCES suppliers (code),
  ADD COLUMN unit_cost numeric(14, 4) CHECK (unit_cost >= 0),
  ADD CONSTRAINT spec_components_one_component_check
    CHECK ((component_spec_id IS NULL) <> (component_part_id IS NULL)),
  ADD CONSTRAINT spec_components_bought_in_check
    CHECK (component_part_id IS NOT NULL OR (supplier_code IS NULL AND unit_cost IS NULL)),
  ADD UNIQUE (spec_version_id, component_part_id);
CREATE INDEX spec_components_part_idx ON spec_components (component_part_id)
  WHERE component_part_id IS NOT NULL;

-- Frozen with the rest of the kit's needs when it is ordered. `bought_in`: a purchase order
-- line covers what stock does not, where other components get a job. `use_stock`: whether free
-- stock may be held for the kit, or every component is made (or bought) new.
ALTER TABLE kit_job_components
  ADD COLUMN bought_in boolean NOT NULL DEFAULT false,
  ADD COLUMN supplier_code text REFERENCES suppliers (code),
  ADD COLUMN unit_cost numeric(14, 4) CHECK (unit_cost >= 0),
  ADD COLUMN use_stock boolean NOT NULL DEFAULT true;

-- What amending a kit line did to its components: a component job resized, re-dated or
-- cancelled (quantity_to 0), a new one raised, stock held for the kit, or the quantity of a
-- bought-in part still to order.
CREATE TABLE sales_order_line_amendment_components (
  amendment_id   integer NOT NULL
                   REFERENCES sales_order_line_amendments (id) ON DELETE CASCADE,
  seq            integer NOT NULL CHECK (seq > 0),
  kind           text NOT NULL CHECK (kind IN ('job', 'new_job', 'stock', 'to_order')),
  part_id        integer NOT NULL REFERENCES parts (id),
  wo_no          integer REFERENCES works_orders (wo_no),
  quantity_from  numeric(14, 2) NOT NULL CHECK (quantity_from >= 0),
  quantity_to    numeric(14, 2) NOT NULL CHECK (quantity_to >= 0),
  due_from       date,
  due_to         date,
  PRIMARY KEY (amendment_id, seq),
  CHECK ((due_from IS NULL) = (due_to IS NULL)),
  CHECK ((wo_no IS NOT NULL) = (kind IN ('job', 'new_job')))
);

-- A crew booking names its lead as its operator, with the crew size beside it, so the operator
-- rule is the same for every booking again (P5). NOT VALID: crew bookings made before this keep
-- their empty operator.
ALTER TABLE production_bookings DROP CONSTRAINT production_bookings_operator_check;
ALTER TABLE production_bookings
  ADD CONSTRAINT production_bookings_operator_check
  CHECK (operator_code IS NOT NULL OR corrects_id IS NOT NULL) NOT VALID;

-- A kit only packed together has no assembly step to book, so the kits' stock receipt carries
-- the crew too. Null on stock booked from any other job.
ALTER TABLE job_receipts
  ADD COLUMN operator_code text,
  ADD COLUMN operator_k text GENERATED ALWAYS AS ('operator') STORED,
  ADD COLUMN crew_size integer CHECK (crew_size > 0),
  ADD FOREIGN KEY (operator_k, operator_code) REFERENCES reference_codes (kind, code);
