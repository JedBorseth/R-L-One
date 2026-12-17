-- A sample request can raise a job to make it (docs/orderline-departures.md, "Samples are made
-- on a job of their own"). The job points at its sample; the sample's "to make, being made,
-- made" is read from the job, so it is stored once.
--
-- Nothing changes for existing jobs (none is a sample's) or sample requests.
ALTER TABLE works_orders
  ADD COLUMN spec_sample_id integer REFERENCES spec_samples (id),
  -- A sample's job is for nothing else: no order line, no kit.
  ADD CONSTRAINT works_orders_sample_alone
    CHECK (spec_sample_id IS NULL OR (sales_order_line_id IS NULL AND kit_wo_no IS NULL));

-- One job per sample at a time, however often the button is pressed. A cancelled job stays on
-- file and makes room for another.
CREATE UNIQUE INDEX works_orders_sample_idx ON works_orders (spec_sample_id)
  WHERE spec_sample_id IS NOT NULL AND status <> 'cancelled';

-- Search lists a sample's job as one ("ZZ Boxes · Sample 2") and finds it by those words.
CREATE OR REPLACE VIEW search_job_docs AS
SELECT w.wo_no AS id, 'job' AS kind, w.wo_no::text AS key, w.wo_no::text AS number,
       coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '') AS title,
       concat_ws(' · ', c.name, 'Order ' || l.order_no, 'Sample ' || sa.sample_no) AS subtitle,
       c.code AS account_code, w.status, w.status IN ('open', 'in_progress') AS is_open,
       w.due_on AS doc_date, w.wo_no::bigint AS seq, NULL::text AS number_alt,
       search_text(concat_ws(' ', w.wo_no, c.code, c.name, l.order_no, p.part_no, l.description,
                             p.description, v.description, v.customer_ref, v.alt_ref,
                             so.customer_po, l.customer_po, 'sample ' || sa.sample_no)) AS haystack
FROM works_orders w
JOIN parts p ON p.id = w.part_id
LEFT JOIN spec_versions v ON v.id = p.spec_version_id
LEFT JOIN sales_order_lines l ON l.id = w.sales_order_line_id
LEFT JOIN sales_orders so ON so.order_no = l.order_no
LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
LEFT JOIN spec_samples sa ON sa.id = w.spec_sample_id;
