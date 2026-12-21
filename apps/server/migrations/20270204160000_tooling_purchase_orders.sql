-- Tooling purchase orders (Trello card 69): steel dies and print plates are bought on a PO of
-- their own, tied to the tooling register, the items and the job. OrderlineBOX put them on a
-- sundries PO with nothing tying them to the die or plate (docs/departures.md, "Dies and
-- plates have their own PO").
--
-- A tooling PO line buys one die or plate set: a new one (its number, die type or colours,
-- described on the line) or a replacement or spare for one already in the register
-- (`tooling_id`). Receiving it creates or updates the register record and names it on the
-- items the line lists (their die or plate reference).

ALTER TABLE purchase_orders
  DROP CONSTRAINT purchase_orders_type_check,
  ADD CONSTRAINT purchase_orders_type_check
    CHECK (type IN ('sundry', 'board', 'stocked_product', 'back_to_back', 'tooling'));

ALTER TABLE purchase_order_lines
  ADD COLUMN tooling_kind      text CHECK (tooling_kind IN ('die', 'plate')),
  -- The register record: picked for a replacement or spare, set on receipt for a new tool.
  ADD COLUMN tooling_id        integer REFERENCES tooling (id),
  -- A new tool's number, as it will be marked; blank until known.
  ADD COLUMN tooling_number    text NOT NULL DEFAULT ''
    CHECK (tooling_number = btrim(tooling_number) AND length(tooling_number) <= 30),
  ADD COLUMN tooling_die_type  text CHECK (tooling_die_type IN ('flatbed', 'rotary', 'jumbo')),
  ADD COLUMN tooling_colours   text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(tooling_colours) <= 6),
  -- The items (specs) the tool is for: receiving names it on each.
  ADD COLUMN tooling_spec_ids  integer[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(tooling_spec_ids) <= 50),
  ADD CONSTRAINT purchase_order_lines_tooling_fields CHECK (
    tooling_kind IS NOT NULL OR (
      tooling_id IS NULL AND tooling_number = '' AND tooling_die_type IS NULL
      AND cardinality(tooling_colours) = 0 AND cardinality(tooling_spec_ids) = 0)),
  ADD CONSTRAINT purchase_order_lines_tooling_kind_fields CHECK (
    tooling_kind IS DISTINCT FROM 'plate' OR tooling_die_type IS NULL);

CREATE INDEX purchase_order_lines_tooling_idx ON purchase_order_lines (tooling_id)
  WHERE tooling_id IS NOT NULL;
CREATE INDEX purchase_order_lines_tooling_specs_idx ON purchase_order_lines
  USING gin (tooling_spec_ids) WHERE tooling_kind IS NOT NULL;

-- A quote says a new die or a new plate set is to be made for it, and the plate's colours.
ALTER TABLE quotes
  ADD COLUMN new_die_needed     boolean NOT NULL DEFAULT false,
  ADD COLUMN new_plate_needed   boolean NOT NULL DEFAULT false,
  ADD COLUMN new_plate_colours  text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(new_plate_colours) <= 6);

-- Tooling to order: a die or plate set a won quote said is needed, proposed when it was
-- converted, the way Board to order proposes board. Nothing is bought until someone raises the
-- PO (`po_line_id`); a cancelled PO line puts it back to order. Dismissed: not to be bought
-- after all (an old die will do).
CREATE TABLE tooling_needs (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('die', 'plate')),
  spec_id         integer NOT NULL REFERENCES specs (id) ON DELETE CASCADE,
  sales_order_no  integer REFERENCES sales_orders (order_no) ON DELETE CASCADE,
  quote_id        integer REFERENCES quotes (id) ON DELETE SET NULL,
  colours         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(colours) <= 6),
  -- What the customer is charged for it, home currency: the quote's die or plate charges.
  charge          numeric(12, 2) NOT NULL DEFAULT 0 CHECK (charge >= 0),
  po_line_id      integer REFERENCES purchase_order_lines (id) ON DELETE SET NULL,
  dismissed_at    timestamptz,
  dismissed_by    text REFERENCES auth_user (id),
  dismiss_note    text NOT NULL DEFAULT '' CHECK (length(dismiss_note) <= 500),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES auth_user (id),
  CHECK (kind = 'plate' OR cardinality(colours) = 0)
);

CREATE INDEX tooling_needs_spec_idx ON tooling_needs (spec_id);
CREATE INDEX tooling_needs_po_line_idx ON tooling_needs (po_line_id) WHERE po_line_id IS NOT NULL;
CREATE INDEX tooling_needs_open_idx ON tooling_needs (created_at)
  WHERE dismissed_at IS NULL;

-- Put the new table in the live change feed (docs/live-updates.md).
SELECT track_live_changes();
