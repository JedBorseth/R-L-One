-- Global search (⌘K) finds supplier invoices: by the supplier's invoice number, our internal
-- reference, the supplier, and the POs whose receipts they bill. Built as the other kinds are
-- (20261228170000_search_documents.sql).

CREATE VIEW search_supplier_invoice_docs AS
SELECT pi.id, 'supplier_invoice' AS kind, pi.id::text AS key, pi.invoice_no AS number,
       s.name AS title,
       concat_ws(' · ', 'PO ' || l.po_nos, nullif(pi.internal_ref, '')) AS subtitle,
       pi.supplier_code AS account_code, pi.status, pi.status = 'entered' AS is_open,
       pi.invoice_date AS doc_date, pi.id::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', pi.invoice_no, pi.internal_ref, s.code, s.name, l.po_nos))
         AS haystack
FROM purchase_invoices pi
JOIN suppliers s ON s.code = pi.supplier_code
CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT g.po_no::text, ', ') AS po_nos
  FROM purchase_invoice_lines il
  JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
  JOIN goods_receipts g ON g.grn_no = gl.grn_no
  WHERE il.invoice_id = pi.id
) l;

-- The same as every other search_refresh_<kind>.
CREATE FUNCTION search_refresh_supplier_invoice(p_ids integer[]) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ids = '{}' THEN RETURN; END IF;
  PERFORM 1 FROM search_documents
  WHERE kind = 'supplier_invoice' AND key = ANY (p_ids::text[])
  ORDER BY kind, key FOR NO KEY UPDATE;

  INSERT INTO search_documents AS d
    (kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
     number_alt, haystack)
  SELECT kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq,
         number_alt, haystack
  FROM search_supplier_invoice_docs WHERE id = ANY (p_ids)
  ON CONFLICT (kind, key) DO UPDATE SET
    number = EXCLUDED.number, title = EXCLUDED.title, subtitle = EXCLUDED.subtitle,
    account_code = EXCLUDED.account_code, status = EXCLUDED.status,
    is_open = EXCLUDED.is_open, doc_date = EXCLUDED.doc_date, seq = EXCLUDED.seq,
    number_alt = EXCLUDED.number_alt, haystack = EXCLUDED.haystack
  WHERE (d.number, d.title, d.subtitle, d.account_code, d.status, d.is_open, d.doc_date,
         d.seq, d.number_alt, d.haystack)
    IS DISTINCT FROM
        (EXCLUDED.number, EXCLUDED.title, EXCLUDED.subtitle, EXCLUDED.account_code,
         EXCLUDED.status, EXCLUDED.is_open, EXCLUDED.doc_date, EXCLUDED.seq,
         EXCLUDED.number_alt, EXCLUDED.haystack);
END
$$;

-- As before, and a supplier's new code or name reaches its invoices.
CREATE OR REPLACE FUNCTION search_suppliers_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR NEW.code <> OLD.code) THEN
    DELETE FROM search_documents WHERE kind = 'supplier' AND key = OLD.code;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.code, NEW.name) <> (OLD.code, OLD.name) THEN
    PERFORM search_refresh_purchase_order(ARRAY(
      SELECT po_no FROM purchase_orders WHERE supplier_code = NEW.code));
  END IF;
  PERFORM search_refresh_supplier(ARRAY[NEW.code]);
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.code, NEW.name, NEW.inactive) <> (OLD.code, OLD.name, OLD.inactive) THEN
      PERFORM search_refresh_supplier_contact(ARRAY(
        SELECT id FROM supplier_contacts WHERE supplier_code = NEW.code));
    END IF;
    IF (NEW.code, NEW.name) <> (OLD.code, OLD.name) THEN
      PERFORM search_refresh_goods_receipt(ARRAY(
        SELECT g.grn_no FROM purchase_orders po JOIN goods_receipts g ON g.po_no = po.po_no
        WHERE po.supplier_code = NEW.code));
      PERFORM search_refresh_supplier_invoice(ARRAY(
        SELECT id FROM purchase_invoices WHERE supplier_code = NEW.code));
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_purchase_invoices_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND search_supplier_renamed(OLD.supplier_code, NEW.supplier_code) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    DELETE FROM search_documents WHERE kind = 'supplier_invoice' AND key = OLD.id::text;
  ELSE
    PERFORM search_refresh_supplier_invoice(ARRAY[NEW.id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE FUNCTION search_purchase_invoice_lines_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM search_refresh_supplier_invoice(ARRAY[OLD.invoice_id]);
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.invoice_id <> OLD.invoice_id) THEN
    PERFORM search_refresh_supplier_invoice(ARRAY[NEW.invoice_id]);
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER search_added_or_deleted AFTER INSERT OR DELETE ON purchase_invoices
  FOR EACH ROW EXECUTE FUNCTION search_purchase_invoices_changed();
CREATE TRIGGER search_updated
  AFTER UPDATE OF supplier_code, invoice_no, internal_ref, status, invoice_date
  ON purchase_invoices FOR EACH ROW
  WHEN ((OLD.supplier_code, OLD.invoice_no, OLD.internal_ref, OLD.status, OLD.invoice_date)
        IS DISTINCT FROM
        (NEW.supplier_code, NEW.invoice_no, NEW.internal_ref, NEW.status, NEW.invoice_date))
  EXECUTE FUNCTION search_purchase_invoices_changed();

CREATE TRIGGER search_added_or_deleted AFTER INSERT OR DELETE ON purchase_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION search_purchase_invoice_lines_changed();
CREATE TRIGGER search_updated AFTER UPDATE OF invoice_id, grn_line_id
  ON purchase_invoice_lines FOR EACH ROW
  WHEN ((OLD.invoice_id, OLD.grn_line_id) IS DISTINCT FROM (NEW.invoice_id, NEW.grn_line_id))
  EXECUTE FUNCTION search_purchase_invoice_lines_changed();

-- The invoices already here.
SELECT search_refresh_supplier_invoice(ARRAY(SELECT id FROM purchase_invoices));
