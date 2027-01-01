-- A draft BOL keeps what the shipper said of the rest of a line that ships short: that it closes
-- the line (complete_line), or that the rest will follow (rest_follows). Neither: nobody has said,
-- as on every draft made until now, and confirming it asks.
ALTER TABLE draft_despatch_lines
  ADD COLUMN rest_follows boolean NOT NULL DEFAULT false,
  ADD CHECK (NOT (complete_line AND rest_follows));
