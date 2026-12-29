-- A customer's or supplier's new code is taken up by every record that names the account.
--
-- `20261213000700_rename_account_codes.sql` made every foreign key to customers(code) and
-- suppliers(code) cascade an update, but tables added after it declared theirs without
-- ON UPDATE CASCADE: order-status links, stocktakes, draft despatches and ink parts for a
-- customer; spec components, kit job components, supplier price changes, roll grades, roll
-- supplier rules, ink parts and supplier sheet limits for a supplier. The database refused to
-- rename an account that had one of those. Each of them cascades now, and
-- apps/server/test/customers.test.ts fails when a later table leaves it out.
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT conrelid::regclass AS tbl, conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid IN ('customers'::regclass, 'suppliers'::regclass)
      AND confupdtype = 'a'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s ON UPDATE CASCADE',
                   fk.tbl, fk.conname, fk.conname, fk.def);
  END LOOP;
END $$;

-- The old system still knows a renamed account by the code it was imported under. The next
-- import reads that code here and finds the same account, instead of adding it again under its
-- old code and moving its records back (apps/server/src/orderline-import). Only a code the
-- old system knows the account by is remembered: one an import brought it under, or one an
-- import found it under in RL One already (entity `customer_known` / `supplier_known`). A code
-- only RL One ever used means nothing to the old system.
CREATE TABLE IF NOT EXISTS account_former_codes (
  kind text NOT NULL CHECK (kind IN ('customer', 'supplier')),
  former_code text NOT NULL,
  code text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, former_code)
);

-- Some records keep an account's code as plain text, with no foreign key, because they outlive
-- what they record or hold it inside JSON: a past recost and its lines, the list of deleted
-- items, the history of a supplier's material prices, and a board price typed on a quote. They
-- take the new code too, so a past recost still names its customer and the old code is free
-- for another account.
CREATE OR REPLACE FUNCTION account_logs_follow_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  account_kind text := CASE TG_TABLE_NAME WHEN 'customers' THEN 'customer' ELSE 'supplier' END;
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    -- Renamed again: the codes it had before lead to the newest. Renamed back to a code it
    -- had: that code is its own again.
    UPDATE account_former_codes SET code = NEW.code, changed_at = now()
    WHERE kind = account_kind AND code = OLD.code;
    DELETE FROM account_former_codes
    WHERE kind = account_kind AND former_code = NEW.code AND code = NEW.code;
    -- A former code already on file belongs to the account the old system knows by it, so an
    -- account made later under that code and renamed does not take it over.
    IF EXISTS (SELECT 1 FROM orderline_import_keys
               WHERE entity IN (account_kind, account_kind || '_known')
                 AND source_key = OLD.code) THEN
      INSERT INTO account_former_codes (kind, former_code, code)
      VALUES (account_kind, OLD.code, NEW.code)
      ON CONFLICT (kind, former_code) DO NOTHING;
    END IF;
    IF TG_TABLE_NAME = 'customers' THEN
      UPDATE spec_recost_lines SET customer_code = NEW.code WHERE customer_code = OLD.code;
      UPDATE spec_deletions SET customer_code = NEW.code WHERE customer_code = OLD.code;
      -- The recost's own heading: "Items that belong to <code> <name>".
      UPDATE spec_recosts
      SET scope = jsonb_set(scope, '{customerCode}', to_jsonb(NEW.code)),
          scope_label = replace(scope_label, 'belong to ' || OLD.code || ' ',
                                'belong to ' || NEW.code || ' ')
      WHERE scope ->> 'customerCode' = OLD.code;
    ELSE
      UPDATE supplier_material_price_history SET supplier_code = NEW.code
      WHERE supplier_code = OLD.code;
      -- A board price typed on a quote names its supplier inside the quote's inputs. jsonb
      -- prints a key as "key": "value", and a code is letters and digits, so the text swap
      -- is exact.
      UPDATE quotes
      SET inputs = replace(inputs::text, '"supplierCode": "' || OLD.code || '"',
                           '"supplierCode": "' || NEW.code || '"')::jsonb
      WHERE position('"supplierCode": "' || OLD.code || '"' IN inputs::text) > 0;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS account_logs_follow_code ON customers;
DROP TRIGGER IF EXISTS account_logs_follow_code ON suppliers;
CREATE TRIGGER account_logs_follow_code AFTER UPDATE OF code ON customers
  FOR EACH ROW EXECUTE FUNCTION account_logs_follow_code();
CREATE TRIGGER account_logs_follow_code AFTER UPDATE OF code ON suppliers
  FOR EACH ROW EXECUTE FUNCTION account_logs_follow_code();

SELECT track_live_changes();
