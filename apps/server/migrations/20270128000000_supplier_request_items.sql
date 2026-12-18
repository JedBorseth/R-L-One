-- A supplier quote request's kit list (OrderlineBOX PCKt001dk): the items the supplier is asked
-- to price, each an item number or a description, each with its own quantities. A request made
-- before this asked for one item; it becomes a one-item list.
CREATE TABLE supplier_request_items (
  request_no   integer NOT NULL REFERENCES supplier_requests (request_no) ON DELETE CASCADE,
  seq          integer NOT NULL CHECK (seq > 0),
  spec_id      integer REFERENCES specs (id),
  description  text NOT NULL,
  PRIMARY KEY (request_no, seq)
);
CREATE INDEX supplier_request_items_spec_idx ON supplier_request_items (spec_id)
  WHERE spec_id IS NOT NULL;

INSERT INTO supplier_request_items (request_no, seq, spec_id, description)
SELECT request_no, 1, spec_id, description FROM supplier_requests;

-- Each quantity belongs to one item. A break's seq stays numbered across the whole request, so
-- the supplier's prices are still entered by seq.
ALTER TABLE supplier_request_breaks ADD COLUMN item_seq integer NOT NULL DEFAULT 1;
ALTER TABLE supplier_request_breaks ALTER COLUMN item_seq DROP DEFAULT;
ALTER TABLE supplier_request_breaks
  ADD CONSTRAINT supplier_request_breaks_item_fkey FOREIGN KEY (request_no, item_seq)
  REFERENCES supplier_request_items (request_no, seq) ON DELETE CASCADE;

-- New tables join the live change feed (docs/live-updates.md).
SELECT track_live_changes();
