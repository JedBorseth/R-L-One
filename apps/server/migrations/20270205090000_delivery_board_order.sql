-- The order of cards in a delivery board lane (Trello card 75; docs/transport.md, "Delivery
-- board"): staff drag cards up and down a lane to put them in the order they want. A card's
-- place in Unscheduled, Hold, Customer pick-up / courier or a day's "no trip yet" part; low
-- first. Null sorts after every number, by due date, as a card nobody has ordered. On a trip
-- the order is the trip's own (trip_order_lines.seq), not this.
ALTER TABLE delivery_board_places ADD COLUMN sort_order integer CHECK (sort_order > 0);
