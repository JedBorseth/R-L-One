-- How a quote reached the customer, on each row of the sent log (docs/quoting.md, "Sending").
--
-- Staff also hand quotes over and read them out on the phone, so a send names people as well as
-- email addresses. Rows logged so far that name an address went by email; the ones that name
-- nobody didn't say how they went. Quotes marked sent on the customer's copy before now have no
-- row at all, and stay without one: nothing on file says who they went to.

ALTER TABLE quote_sends
  ADD COLUMN method text NOT NULL DEFAULT 'email'
    CHECK (method IN ('email', 'in_person', 'phone', 'other'));

UPDATE quote_sends SET method = 'other' WHERE cardinality(recipients) = 0;
