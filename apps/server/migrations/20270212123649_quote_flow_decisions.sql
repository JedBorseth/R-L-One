-- Quotes: samples before there is an item, approval price by price, multi-part quotes, terms on
-- the quote, order minimums on items, intake on quote requests, preferred board suppliers by
-- MSF and customer, and a reminder when a supplier's reply is due (docs/quoting.md).

-- 1. A sample can be of a quote that is no item yet; converting the quote fills in the item.
-- Samples on file are all an item's, and stay so.
ALTER TABLE spec_samples
  ALTER COLUMN spec_id DROP NOT NULL,
  ALTER COLUMN version_no DROP NOT NULL,
  ADD COLUMN quote_id integer REFERENCES quotes (id),
  ADD CONSTRAINT spec_samples_item_version CHECK ((spec_id IS NULL) = (version_no IS NULL)),
  ADD CONSTRAINT spec_samples_item_or_quote CHECK (num_nonnulls(spec_id, quote_id) > 0);
CREATE INDEX spec_samples_quote_idx ON spec_samples (quote_id) WHERE quote_id IS NOT NULL;

-- History files a sample under its item, or under its quote until there is one.
CREATE FUNCTION sample_history_root(sample jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN sample ->> 'spec_id' IS NOT NULL THEN ARRAY['specs', sample ->> 'spec_id']
              ELSE ARRAY['quotes', sample ->> 'quote_id'] END
$$;
UPDATE change_history_tables SET root_table = '*', root_expr = 'sample_history_root($1)'
WHERE table_name = 'spec_samples';

-- 2. An approver's answer to each price: approved or not, the price it was given on, and the
-- lowest it may be sold at without asking again. Quotes approved before this have none: every
-- price is approved as it stands, with no minimum.
CREATE TABLE quote_price_approvals (
  quote_id        integer NOT NULL REFERENCES quotes (id) ON DELETE CASCADE,
  quantity        numeric(14, 2) NOT NULL,
  approved        boolean NOT NULL,
  unit_price      numeric(14, 5) NOT NULL,
  min_unit_price  numeric(14, 5) CHECK (min_unit_price > 0),
  decided_by      text REFERENCES auth_user (id) ON DELETE SET NULL,
  decided_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quote_id, quantity),
  CHECK (approved OR min_unit_price IS NULL)
);
ALTER TABLE quote_events DROP CONSTRAINT quote_events_action_check;
ALTER TABLE quote_events ADD CONSTRAINT quote_events_action_check CHECK (action IN (
  'created', 'submitted', 'withdrawn', 'approved', 'changes', 'rejected', 'approval_taken_back',
  'edited_after_approval', 'sent', 'won', 'lost', 'reopened', 'converted', 'duplicated',
  'requoted', 'ai_reviewed', 'sheet_size'));

-- 3. A multi-part quote: quotes for one customer sold together, each a part (A, B, C ...).
CREATE TABLE quote_sets (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL DEFAULT '' CHECK (length(name) <= 200),
  -- What the customer is quoted: a price for each part, or one price for the set.
  price_by    text NOT NULL DEFAULT 'part' CHECK (price_by IN ('part', 'set')),
  created_by  text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE quote_set_parts (
  quote_id     integer PRIMARY KEY REFERENCES quotes (id) ON DELETE CASCADE,
  set_id       integer NOT NULL REFERENCES quote_sets (id) ON DELETE CASCADE,
  -- Its place, which is its letter: 1 is part A.
  seq          integer NOT NULL CHECK (seq BETWEEN 1 AND 26),
  -- How many of it go in one set.
  per_set      integer NOT NULL DEFAULT 1 CHECK (per_set > 0),
  -- The part whose price it is included in (its `seq`); null when it has its own.
  included_in  integer CHECK (included_in <> seq),
  UNIQUE (set_id, seq) DEFERRABLE INITIALLY DEFERRED
);

-- 4. Terms: every wording Setup has had, by number, and on each quote its own terms (null
-- follows Setup's) and what it was sent with. Quotes sent before this kept nothing, so they go
-- on printing Setup's terms of the day.
CREATE TABLE quoting_terms_versions (
  version            integer PRIMARY KEY CHECK (version > 0),
  terms              text NOT NULL,
  closing            text NOT NULL,
  print_valid_until  boolean NOT NULL,
  created_by         text REFERENCES auth_user (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE quotes
  ADD COLUMN own_terms text,
  ADD COLUMN sent_terms jsonb;

-- 5. The least the item is sold in, how often the customer orders it and its lead time, on the
-- quote and the item it becomes. Blank on everything on file.
ALTER TABLE quotes
  ADD COLUMN min_order_qty integer CHECK (min_order_qty > 0),
  ADD COLUMN reorder_frequency text NOT NULL DEFAULT '' CHECK (length(reorder_frequency) <= 60),
  ADD COLUMN lead_time_days integer CHECK (lead_time_days BETWEEN 1 AND 365);
ALTER TABLE specs
  ADD COLUMN min_order_qty integer CHECK (min_order_qty > 0),
  ADD COLUMN reorder_frequency text NOT NULL DEFAULT '' CHECK (length(reorder_frequency) <= 60),
  ADD COLUMN lead_time_days integer CHECK (lead_time_days BETWEEN 1 AND 365);

-- 6. What a quote request asks at intake, all of it optional (domain `QuoteIntake`).
ALTER TABLE quote_requests ADD COLUMN intake jsonb NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(intake) = 'object');

-- 7. Preferred board suppliers for an order's MSF, and for one customer's board.
ALTER TABLE board_supplier_rules
  ADD COLUMN min_msf numeric(12, 3) CHECK (min_msf > 0),
  ADD COLUMN max_msf numeric(12, 3) CHECK (max_msf > 0),
  ADD COLUMN customer_code text REFERENCES customers (code) ON UPDATE CASCADE ON DELETE CASCADE,
  ADD CHECK (min_msf < max_msf);
CREATE INDEX board_supplier_rules_customer ON board_supplier_rules (customer_code)
  WHERE customer_code IS NOT NULL;

-- 8. The reply-by day whoever asked a supplier was last reminded of. Requests already past
-- theirs count as reminded, so the first run does not send one for each.
ALTER TABLE supplier_requests ADD COLUMN reminded_reply_by date;
UPDATE supplier_requests SET reminded_reply_by = reply_by WHERE reply_by < current_date;

INSERT INTO change_history_tables
  (table_name, root_table, root_expr, label_column, skipped_columns, whole_columns) VALUES
  ('quote_price_approvals', 'quotes', 'quote_id', 'quantity', '{quote_id,decided_by,decided_at}', '{}'),
  ('quote_set_parts', 'quotes', 'quote_id', NULL, '{quote_id}', '{}'),
  -- What a set is called and how it is priced show on its first part.
  ('quote_sets', 'quotes',
   '(SELECT quote_id FROM quote_set_parts WHERE set_id = ($1->>''id'')::int ORDER BY seq LIMIT 1)',
   NULL, '{id,created_by}', '{}'),
  ('quoting_terms_versions', NULL, NULL, 'version', '{created_by}', '{terms,closing}');
SELECT track_change_history();
SELECT track_live_changes();
