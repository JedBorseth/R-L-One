-- A quote whose board has no price has a cost that leaves the board out, so its margin says
-- nothing. `cost_missing` is worked out from its results, for the lists and the approval rules.
-- `approved_without_cost`: the approver approved it knowing that, which is what lets it go to the
-- customer; it counts only while the quote is approved.
-- `asker_told_at`: whoever logged the request it answers was told it has prices.
ALTER TABLE quotes
  ADD COLUMN cost_missing boolean NOT NULL GENERATED ALWAYS AS (
    coalesce(jsonb_path_exists(results, '$.columns[*].unpriced ? (@.type() == "string")'), false)
  ) STORED,
  ADD COLUMN approved_without_cost boolean NOT NULL DEFAULT false,
  ADD COLUMN asker_told_at timestamptz;

-- A stamp for the notices, not a change to the quote.
UPDATE change_history_tables SET skipped_columns = skipped_columns || '{asker_told_at}'
WHERE table_name = 'quotes';
