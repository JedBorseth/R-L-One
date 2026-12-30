-- The logs that aren't in the record of changes (stock movements, counts, an order line's
-- amendments, a quote's and an item's events…) say, as History does, that a change was made through
-- an AI (docs/change-history.md, "Tables with their own log"). The default reads what the save's
-- transaction says, so no insert names it. Rows from before don't say.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'board_decision_events', 'ink_counts', 'invoice_amendments', 'order_date_changes',
    'po_line_eta_changes', 'quote_events', 'sales_order_line_amendments', 'spec_deletions',
    'spec_events', 'spec_recosts', 'staff_access_audit', 'stock_movements', 'stocktake_counts',
    'supplier_material_price_history'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN via_ai boolean NOT NULL DEFAULT false', t);
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN via_ai
       SET DEFAULT coalesce(current_setting(''rlone.via_ai'', true), '''') = ''on''', t);
  END LOOP;
END $$;

-- Who a log says did something: "ZZ Name", or "ZZ Name via AI MCP".
CREATE FUNCTION said_by(name text, via_ai boolean) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN via_ai AND name <> '' THEN name || ' via AI MCP' ELSE name END
$$;
