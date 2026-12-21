-- The delivery board (Trello card 62; docs/transport.md, "Delivery board"): the delivery
-- schedule as lanes, as the shop planned deliveries on its Trello board.
--
-- Where a delivery still owed sits: an order line, and its call-off instalment (0 for a line
-- without one, or the quantity no instalment calls off). A delivery with no row is
-- Unscheduled. One on a trip (trip_order_lines) shows on its trip's day whatever this says.
CREATE TABLE delivery_board_places (
  sales_order_line_id integer NOT NULL REFERENCES sales_order_lines (id) ON DELETE CASCADE,
  call_off_seq        integer NOT NULL DEFAULT 0,
  lane                text NOT NULL CHECK (lane IN ('unscheduled', 'hold', 'pickup', 'day')),
  -- The day it goes, in the day lane only.
  plan_date           date,
  labels              text[] NOT NULL DEFAULT '{}'
                      CHECK (labels <@ ARRAY['rush', 'appointment']::text[]),
  updated_by          text REFERENCES auth_user (id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sales_order_line_id, call_off_seq),
  CHECK ((lane = 'day') = (plan_date IS NOT NULL))
);

-- Free-text cards staff keep in a lane, such as "pickup 10am ish" on a day.
CREATE TABLE delivery_board_notes (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lane       text NOT NULL CHECK (lane IN ('hold', 'pickup', 'day')),
  note_date  date,
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  created_by text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((lane = 'day') = (note_date IS NOT NULL))
);
CREATE INDEX delivery_board_notes_day ON delivery_board_notes (note_date) WHERE lane = 'day';

SELECT track_live_changes();
