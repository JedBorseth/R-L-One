-- Order-status links for customers (docs/auth.md, "Customer pages"). Staff create a link for
-- one sales order, or for every open order of a customer, and send it themselves. Customers do
-- not sign in: the link's token is the key. Only the token's SHA-256 is stored, so the table
-- can't be used to rebuild a link. A link stops working when it is revoked or after the day it
-- expires on (the database calendar is the business day, see business_time_zone).

CREATE TABLE status_links (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  -- The token's first characters, so staff can tell links apart.
  token_hint      text NOT NULL CHECK (char_length(token_hint) BETWEEN 4 AND 8),
  customer_code   text NOT NULL REFERENCES customers (code),
  -- NULL: every open order of the customer.
  order_no        integer REFERENCES sales_orders (order_no),
  expires_on      date,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text REFERENCES auth_user (id),
  revoked_at      timestamptz,
  revoked_by      text REFERENCES auth_user (id),
  last_viewed_at  timestamptz,
  view_count      integer NOT NULL DEFAULT 0 CHECK (view_count >= 0)
);
CREATE INDEX status_links_order_idx ON status_links (order_no) WHERE order_no IS NOT NULL;
CREATE INDEX status_links_customer_idx ON status_links (customer_code) WHERE order_no IS NULL;
