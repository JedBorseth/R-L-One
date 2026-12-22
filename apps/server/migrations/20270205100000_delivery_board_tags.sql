-- Delivery board tags, appointments and BOL printing (Trello cards 78 and 80;
-- docs/transport.md, "Delivery board").
--
-- Tags: staff keep their own list (name and colour) instead of the fixed Rush / Appointment
-- labels. Rush, Morning and Blind ship to start. A tag marked `blind` makes a BOL drafted from
-- the board start blind.
CREATE TABLE delivery_board_tags (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 30),
  colour      text NOT NULL
              CHECK (colour IN ('red', 'orange', 'yellow', 'green', 'blue', 'purple', 'grey')),
  blind       boolean NOT NULL DEFAULT false,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX delivery_board_tags_name ON delivery_board_tags (lower(btrim(name)));

INSERT INTO delivery_board_tags (name, colour, blind, sort_order) VALUES
  ('Rush', 'red', false, 1),
  ('Morning', 'yellow', false, 2),
  ('Blind ship', 'purple', true, 3);

-- The tags on a delivery card: an order line and its call-off instalment (0 for none), as in
-- delivery_board_places.
CREATE TABLE delivery_board_card_tags (
  sales_order_line_id integer NOT NULL REFERENCES sales_order_lines (id) ON DELETE CASCADE,
  call_off_seq        integer NOT NULL DEFAULT 0,
  tag_id              integer NOT NULL REFERENCES delivery_board_tags (id) ON DELETE CASCADE,
  PRIMARY KEY (sales_order_line_id, call_off_seq, tag_id)
);
CREATE INDEX delivery_board_card_tags_tag ON delivery_board_card_tags (tag_id);

-- A delivery's appointment: a time (`starts_at` alone), a window (`starts_at` to `ends_at`),
-- or neither when the customer wants one and the time isn't set yet; with a short note.
CREATE TABLE delivery_board_appointments (
  sales_order_line_id integer NOT NULL REFERENCES sales_order_lines (id) ON DELETE CASCADE,
  call_off_seq        integer NOT NULL DEFAULT 0,
  starts_at           time,
  ends_at             time,
  note                text NOT NULL DEFAULT '' CHECK (length(note) <= 100),
  updated_by          text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sales_order_line_id, call_off_seq),
  CHECK (ends_at IS NULL OR (starts_at IS NOT NULL AND ends_at > starts_at))
);

-- Cards labelled Rush keep it as the Rush tag; cards labelled Appointment get an appointment
-- with no time yet, shown as "Appointment (time not set)".
INSERT INTO delivery_board_card_tags (sales_order_line_id, call_off_seq, tag_id)
SELECT p.sales_order_line_id, p.call_off_seq, t.id
FROM delivery_board_places p
JOIN delivery_board_tags t ON t.name = 'Rush'
WHERE 'rush' = ANY (p.labels);

INSERT INTO delivery_board_appointments (sales_order_line_id, call_off_seq, updated_by,
                                         updated_at)
SELECT p.sales_order_line_id, p.call_off_seq, p.updated_by, p.updated_at
FROM delivery_board_places p
WHERE 'appointment' = ANY (p.labels);

-- A place now only says where a card sits and its order: one in Unscheduled kept only for its
-- labels goes.
DELETE FROM delivery_board_places WHERE lane = 'unscheduled' AND sort_order IS NULL;
ALTER TABLE delivery_board_places DROP COLUMN labels;

-- When a draft note (the BOL printed before the goods ship) was last printed, and by whom.
ALTER TABLE draft_despatches
  ADD COLUMN printed_at timestamptz,
  ADD COLUMN printed_by text REFERENCES auth_user (id) ON DELETE SET NULL;

SELECT track_live_changes();
