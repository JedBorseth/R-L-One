-- Tax is worked out for each tax on the invoice's total, as QuickBooks Online does, and no longer
-- line by line (docs/departures.md, "Tax on the invoice's total"). From now on
-- `InvoiceStore.refreshTotals` does it; this brings the invoices and credits on account still
-- waiting to be issued in line, one tax code at a time (a tax two codes share can still move a cent
-- when the invoice is next saved). What was issued stays as it was.
WITH lines AS (
  SELECT l.id, l.invoice_id, l.tax_code, l.tax_rate_pct, l.goods_value, l.line_no,
         l.deposit_invoice_id IS NULL AND l.goods_value > 0 AS free,
         CASE WHEN l.deposit_invoice_id IS NULL
              THEN round(l.goods_value * l.tax_rate_pct / 100, 2) ELSE l.tax_value END AS tax
  FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
  WHERE i.status = 'pending' AND l.credited_line_id IS NULL
    AND NOT l.tax_credit AND l.tax_split IS NULL
), totals AS (
  SELECT g.invoice_id, g.tax_code, g.tax_rate_pct, g.free,
         round((coalesce((SELECT sum(round(g.goods * (part ->> 'ratePct')::numeric / 100, 2))
                          FROM reference_codes c,
                               jsonb_array_elements(coalesce(c.attributes -> 'components', '[]')) part
                          WHERE c.kind = 'tax_code' AND c.code = g.tax_code
                            AND (c.attributes ->> 'ratePct')::numeric = g.tax_rate_pct),
                         round(g.goods * g.tax_rate_pct / 100, 2)) - g.tax) * 100)::int AS odd
  FROM (SELECT invoice_id, tax_code, tax_rate_pct, sum(goods_value) AS goods, sum(tax) AS tax,
               (count(*) FILTER (WHERE free))::int AS free
        FROM lines GROUP BY invoice_id, tax_code, tax_rate_pct) g
), ranked AS (
  SELECT lines.*, row_number() OVER (PARTITION BY invoice_id, tax_code, tax_rate_pct
                                     ORDER BY goods_value DESC, line_no) AS place
  FROM lines WHERE free
)
UPDATE invoice_lines l
SET tax_value = r.tax + sign(t.odd) * (abs(t.odd) / t.free
                                       + CASE WHEN r.place <= abs(t.odd) % t.free THEN 1 ELSE 0 END)
                        / 100.0
FROM ranked r JOIN totals t ON t.invoice_id = r.invoice_id AND t.tax_rate_pct = r.tax_rate_pct
                           AND t.tax_code IS NOT DISTINCT FROM r.tax_code
WHERE l.id = r.id AND t.odd <> 0;

UPDATE invoices i
SET tax_total = s.tax, total = i.goods_total + s.tax
FROM (SELECT invoice_id, sum(tax_value) AS tax FROM invoice_lines GROUP BY invoice_id) s
WHERE s.invoice_id = i.id AND i.status = 'pending' AND i.tax_total <> s.tax;
