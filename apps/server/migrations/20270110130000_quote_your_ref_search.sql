-- Global search (⌘K) finds a quote by what the customer calls the item (its "Your ref", e.g.
-- BOX32), as it already finds items by their customer ref, and shows it under the quote.

CREATE OR REPLACE VIEW search_quote_docs AS
SELECT q.quote_no AS id, 'quote' AS kind, q.quote_no::text AS key, q.reference AS number,
       coalesce(nullif(q.title, ''), q.description) AS title,
       concat_ws(' · ', c.name, nullif(q.your_ref, '')) AS subtitle,
       q.customer_code AS account_code, q.status,
       q.status IN ('draft', 'sent') AS is_open, q.quote_date AS doc_date,
       q.quote_no::bigint AS seq,
       CASE WHEN q.item_no IS NULL THEN q.quote_no::text END AS number_alt,
       search_text(concat_ws(' ', q.reference, CASE WHEN q.item_no IS NULL THEN q.quote_no END,
                             c.code, c.name, q.title, q.your_ref,
                             q.description)) AS haystack
FROM quotes q
LEFT JOIN customers c ON c.code = q.customer_code;

DROP TRIGGER search_updated ON quotes;
CREATE TRIGGER search_updated AFTER UPDATE OF quote_no, quote_code, item_no, item_version,
    customer_code, title, your_ref, description, status, quote_date
  ON quotes FOR EACH ROW
  WHEN ((OLD.quote_no, OLD.quote_code, OLD.item_no, OLD.item_version, OLD.customer_code,
         OLD.title, OLD.your_ref, OLD.description, OLD.status, OLD.quote_date)
        IS DISTINCT FROM
        (NEW.quote_no, NEW.quote_code, NEW.item_no, NEW.item_version, NEW.customer_code,
         NEW.title, NEW.your_ref, NEW.description, NEW.status, NEW.quote_date))
  EXECUTE FUNCTION search_quotes_changed();

SELECT search_refresh_quote(ARRAY(SELECT quote_no FROM quotes WHERE your_ref <> ''));
