-- Customer quote and order requests (OrderlineBOX PCKt022 and PCKt023; docs/auth.md, "Customer
-- pages"). A customer opens their customer-wide status link and, when staff allowed it on that
-- link, asks for a quote or for a repeat of an item they already buy. A request never becomes
-- a quote or an order by itself: a member of staff accepts it (raising the quote or the order
-- under the normal rules) or declines it, and the customer sees the outcome and any reply on
-- their page. Every text a customer sends is capped here as well as in the contract.

ALTER TABLE status_links ADD COLUMN allow_requests boolean NOT NULL DEFAULT false;
-- Only a customer-wide link may carry requests.
ALTER TABLE status_links ADD CONSTRAINT status_links_requests_customer_only
  CHECK (NOT allow_requests OR order_no IS NULL);

CREATE TABLE portal_requests (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('quote', 'order')),
  customer_code   text NOT NULL REFERENCES customers (code) ON UPDATE CASCADE,
  -- The link it came through, so staff can see which link to revoke if it is misused.
  status_link_id  integer NOT NULL REFERENCES status_links (id),
  status          text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'declined')),
  -- Who asked, as they typed it.
  contact_name    text NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 60),
  contact_email   text NOT NULL DEFAULT '' CHECK (char_length(contact_email) <= 100),
  contact_phone   text NOT NULL DEFAULT '' CHECK (char_length(contact_phone) <= 35),
  customer_ref    text NOT NULL DEFAULT '' CHECK (char_length(customer_ref) <= 30),
  notes           text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  -- A quote request: what it is, in the customer's words.
  description     text NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  style           text NOT NULL DEFAULT '' CHECK (char_length(style) <= 40),
  board_grade     text NOT NULL DEFAULT '' CHECK (char_length(board_grade) <= 40),
  dimensions      text NOT NULL DEFAULT '' CHECK (char_length(dimensions) <= 40),
  colours         text NOT NULL DEFAULT '' CHECK (char_length(colours) <= 60),
  closure         text NOT NULL DEFAULT '' CHECK (char_length(closure) <= 40),
  quantities      integer[] NOT NULL DEFAULT '{}' CHECK (cardinality(quantities) <= 6),
  -- An order request: a repeat of one of the customer's own items.
  spec_id         integer REFERENCES specs (id),
  quantity        integer CHECK (quantity > 0),
  customer_po     text NOT NULL DEFAULT '' CHECK (char_length(customer_po) <= 30),
  wanted_on       date,
  -- Staff's answer, shown to the customer.
  reply           text NOT NULL DEFAULT '' CHECK (char_length(reply) <= 1000),
  quote_no        integer REFERENCES quotes (quote_no) ON DELETE SET NULL,
  order_no        integer REFERENCES sales_orders (order_no),
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz,
  decided_by      text REFERENCES auth_user (id),
  CHECK (kind = 'quote' OR (spec_id IS NOT NULL AND quantity IS NOT NULL AND wanted_on IS NOT NULL)),
  CHECK (kind = 'order' OR (char_length(description) >= 1 AND cardinality(quantities) >= 1)),
  CHECK ((status = 'new') = (decided_at IS NULL))
);
CREATE INDEX portal_requests_customer_idx ON portal_requests (customer_code, created_at DESC);
CREATE INDEX portal_requests_new_idx ON portal_requests (created_at) WHERE status = 'new';

SELECT track_live_changes();
