-- Split job and Merge jobs (audit gap M-18, docs/departures.md "A job can be split, and jobs
-- merged"). An order line keeps one job of its own (works_orders.sales_order_line_id is
-- unique); a job split off it points at that job, and is made for the same line.
ALTER TABLE works_orders
  ADD COLUMN split_from_wo_no integer REFERENCES works_orders (wo_no),
  ADD COLUMN merged_into_wo_no integer REFERENCES works_orders (wo_no),
  ADD CONSTRAINT works_orders_split_check
    CHECK (split_from_wo_no IS NULL
           OR (sales_order_line_id IS NULL AND kit_wo_no IS NULL AND spec_sample_id IS NULL
               AND split_from_wo_no <> wo_no)),
  ADD CONSTRAINT works_orders_merged_check
    CHECK (merged_into_wo_no IS NULL OR status = 'cancelled');
CREATE INDEX works_orders_split_from_idx ON works_orders (split_from_wo_no)
  WHERE split_from_wo_no IS NOT NULL;

-- The order line a job is made for: its own, or the line of the job it was split from. Null for
-- a stock job, a sample's and a kit component's.
CREATE FUNCTION job_line_id(line_id integer, split_from integer) RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT coalesce(line_id, (SELECT sf.sales_order_line_id FROM works_orders sf
                            WHERE sf.wo_no = split_from))
$$;

-- Followers of an order hear about its split jobs too.
CREATE OR REPLACE FUNCTION order_job_changes_noted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM note_order_change(
    job_order_no(job_line_id(NEW.sales_order_line_id, NEW.split_from_wo_no), NEW.kit_wo_no),
    CASE
      WHEN NEW.status = 'complete' THEN 'job_complete'
      WHEN NEW.status = 'in_progress' AND OLD.status = 'open' THEN 'job_started'
    END,
    'job', NEW.wo_no::text);
  RETURN NULL;
END $$;
