-- The pallets a draft BOL's pick list was printed with (docs/despatch-drafts.md, "The pick list"),
-- so the list in the picker's hand, the screen and the shipment name the same pallets though stock
-- moves meanwhile, and two open pick lists don't send two people to one pallet.
CREATE TABLE draft_despatch_picks (
  draft_no             integer NOT NULL,
  sales_order_line_id  integer NOT NULL,
  pallet_id            integer NOT NULL REFERENCES pallets (id) ON DELETE CASCADE,
  quantity             numeric(14, 2) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (draft_no, sales_order_line_id, pallet_id),
  FOREIGN KEY (draft_no, sales_order_line_id)
    REFERENCES draft_despatch_lines (draft_no, sales_order_line_id) ON DELETE CASCADE
);
CREATE INDEX draft_despatch_picks_pallet_idx ON draft_despatch_picks (pallet_id);

SELECT track_live_changes();
