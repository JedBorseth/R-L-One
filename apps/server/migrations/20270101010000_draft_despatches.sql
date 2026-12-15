-- Draft despatch notes (OrderlineBOX PCKt027 / PCKt028, docs/despatch-drafts.md): the lines,
-- quantities and pallets of a despatch prepared for the warehouse to pick and load, without
-- taking stock or raising an invoice. Confirming one makes the real despatch (and its invoice)
-- from it; a draft not wanted is cancelled. Drafts number apart from BOLs, 1 on.
INSERT INTO number_sequences (name, next_value) VALUES ('draft_despatch', 1);

CREATE TABLE draft_despatches (
  draft_no               integer PRIMARY KEY,
  status                 text NOT NULL DEFAULT 'open'
                           CHECK (status IN ('open', 'confirmed', 'cancelled')),
  customer_code          text NOT NULL REFERENCES customers (code),
  -- Where the goods go; null for the account's own address.
  delivery_address_id    integer REFERENCES delivery_addresses (id),
  -- Move the lines' orders to the delivery address when the draft is confirmed.
  move_orders_to_address boolean NOT NULL DEFAULT false,
  -- The day it is to go; the despatch date when confirmed, unless changed then.
  despatch_date          date NOT NULL DEFAULT current_date,
  narrative              text NOT NULL DEFAULT '',
  haulier                text NOT NULL DEFAULT '',
  blind                  boolean NOT NULL DEFAULT false,
  -- Delivery terms keyed on the draft (DeliveryTermsInput); {} keeps the customer's.
  delivery_terms         jsonb NOT NULL DEFAULT '{}'::jsonb,
  gross_weight           numeric(12, 2) CHECK (gross_weight >= 0),
  net_weight             numeric(12, 2) CHECK (net_weight >= 0),
  volume                 numeric(12, 2) CHECK (volume >= 0),
  pallet_count           integer CHECK (pallet_count >= 0),
  pallet_groups          jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- The trip it was drafted for (its drops for this customer); the BOL joins it when confirmed.
  trip_no                integer REFERENCES trips (trip_no) ON DELETE SET NULL,
  -- The BOL it became.
  despatch_no            integer UNIQUE REFERENCES despatch_notes (despatch_no),
  cancel_reason          text NOT NULL DEFAULT '',
  created_by             text REFERENCES auth_user (id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  closed_at              timestamptz,
  CHECK (status <> 'confirmed' OR despatch_no IS NOT NULL)
);
CREATE INDEX draft_despatches_open_idx ON draft_despatches (customer_code) WHERE status = 'open';

CREATE TABLE draft_despatch_lines (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  draft_no             integer NOT NULL REFERENCES draft_despatches (draft_no) ON DELETE CASCADE,
  seq                  integer NOT NULL CHECK (seq > 0),
  sales_order_line_id  integer NOT NULL REFERENCES sales_order_lines (id),
  -- The call-off instalment it delivers. `call_off_named` false: the earliest still owed at
  -- confirmation; true with a null id: the quantity no instalment calls off.
  call_off_id          integer REFERENCES sales_order_call_offs (id) ON DELETE SET NULL,
  call_off_named       boolean NOT NULL DEFAULT false,
  quantity             numeric(14, 2) NOT NULL CHECK (quantity > 0),
  pallet_count         integer CHECK (pallet_count >= 0),
  complete_line        boolean NOT NULL DEFAULT false,
  -- The supplier ships a back-to-back line straight to the customer: no stock is taken.
  drop_ship            boolean NOT NULL DEFAULT false,
  UNIQUE (draft_no, seq),
  UNIQUE (draft_no, sales_order_line_id)
);
CREATE INDEX draft_despatch_lines_order_line_idx ON draft_despatch_lines (sales_order_line_id);

-- Back-to-back despatches (PCKt018b/bc/bd): a line the supplier ships straight to the
-- customer on its back-to-back PO takes no stock off pallets.
ALTER TABLE despatch_lines ADD COLUMN drop_ship boolean NOT NULL DEFAULT false;

-- Live updates (docs/live-updates.md): the new tables join the change feed.
SELECT track_live_changes();
