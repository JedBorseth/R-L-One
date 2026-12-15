-- Work sent out to suppliers and hand work booked by crew. Go-live questionnaire P9 and P10
-- (2026-12-14). See docs/orderline-departures.md ("Outwork" and "Hand work is booked by crew").

-- A route step with an outside process is done by a supplier. Its machine stays on the row: it
-- is where the step would run in-house, so the step can come back without losing its standards.
-- spec_route_ops already has these columns.
ALTER TABLE style_route_ops
  ADD COLUMN outside_process_code text,
  ADD COLUMN outside_process_k text GENERATED ALWAYS AS ('outside_process') STORED,
  ADD FOREIGN KEY (outside_process_k, outside_process_code) REFERENCES reference_codes (kind, code);
ALTER TABLE job_operations
  ADD COLUMN outside_process_code text,
  ADD COLUMN outside_process_k text GENERATED ALWAYS AS ('outside_process') STORED,
  ADD FOREIGN KEY (outside_process_k, outside_process_code) REFERENCES reference_codes (kind, code);
CREATE INDEX job_operations_outside_idx ON job_operations (wo_no)
  WHERE outside_process_code IS NOT NULL;

-- A starting list, so a step can be sent out before anyone sets codes up. Staff add, rename or
-- retire them on Setup > Codes.
INSERT INTO reference_codes (kind, code, description, sort_order) VALUES
  ('outside_process', 'PRINT', 'Printing', 1),
  ('outside_process', 'DIECUT', 'Die cutting', 2),
  ('outside_process', 'GLUE', 'Gluing', 3),
  ('outside_process', 'LAMINATE', 'Laminating', 4),
  ('outside_process', 'ASSY', 'Hand assembly', 5),
  ('outside_process', 'OTHER', 'Other outside work', 6)
ON CONFLICT (kind, code) DO NOTHING;

-- Work centres already on file that do hand work, by their OrderlineBOX names, so they are booked
-- by crew. The import does the same for new ones; Setup > Machines changes it.
UPDATE machines SET capabilities = CASE
    WHEN description ILIKE 'hand assembl%' THEN '{assembler}'::text[]
    WHEN description ILIKE 'stripping%' THEN '{stripper}'::text[]
    ELSE '{hand_work}'::text[] END
WHERE capabilities = '{}'
  AND (description ILIKE 'hand assembl%' OR description ILIKE 'stripping%'
       OR description ILIKE 'labour only%');

-- The job step a PO line pays for (a subcontract line), and how much of the step one unit of
-- the line covers: 1 when both count the same thing, 2 for sheets that make two boxes, the
-- whole step for a LOT price.
ALTER TABLE purchase_order_lines
  ADD COLUMN job_operation_id integer REFERENCES job_operations (id) ON DELETE SET NULL,
  ADD COLUMN step_qty_each numeric(16, 6) NOT NULL DEFAULT 1 CHECK (step_qty_each > 0);
CREATE INDEX purchase_order_lines_operation_idx ON purchase_order_lines (job_operation_id)
  WHERE job_operation_id IS NOT NULL;
CREATE INDEX purchase_order_lines_so_line_idx ON purchase_order_lines (sales_order_line_id)
  WHERE sales_order_line_id IS NOT NULL;

-- What went out to the supplier against a PO line. Append-only: a negative quantity corrects an
-- earlier send-out. What came back is the line's goods receipts.
CREATE TABLE outwork_sends (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_line_id       integer NOT NULL REFERENCES purchase_order_lines (id) ON DELETE CASCADE,
  quantity         numeric(14, 2) NOT NULL CHECK (quantity <> 0),
  sent_on          date NOT NULL DEFAULT current_date,
  notes            text NOT NULL DEFAULT '',
  idempotency_key  text UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       text REFERENCES auth_user (id)
);
CREATE INDEX outwork_sends_line_idx ON outwork_sends (po_line_id);
