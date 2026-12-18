-- Database performance indexes from the query and EXPLAIN audit.
-- Adds indexes only; no tables, columns or data change.

-- 1. Dashboard queues (QueueRepo.counts) and works order lists (WorksOrderRepo)

-- Jobs to book to stock: checks whether any pallet (open or closed) was ever made for a job+part.
-- The existing `pallets_wo_idx` is partial (`WHERE quantity > 0`), so this previously scanned all pallets.
CREATE INDEX IF NOT EXISTS pallets_works_order_part_idx
  ON pallets (works_order_no, part_id)
  WHERE works_order_no IS NOT NULL;

-- Native (non-imported), non-sample, non-cancelled works orders for `jobsToBookToStock`
-- (QueueRepo.counts) and `WorksOrderRepo.list({ toBookToStock: true })`.
CREATE INDEX IF NOT EXISTS works_orders_native_to_book_idx
  ON works_orders (status, due_on, wo_no) INCLUDE (part_id)
  WHERE status <> 'cancelled'
    AND spec_sample_id IS NULL
    AND created_by IS DISTINCT FROM 'orderline-import';

-- All-status works order list newest first (`WorksOrderRepo.list({ newestFirst: true })`).
-- The existing `works_orders_outstanding_due_idx` covers open/in-progress jobs only.
CREATE INDEX IF NOT EXISTS works_orders_due_desc_idx
  ON works_orders (due_on DESC, wo_no DESC);

-- Operations with booked quantity, for the `EXISTS` check in `jobsToBookToStock`.
CREATE INDEX IF NOT EXISTS job_operations_wo_booked_idx
  ON job_operations (wo_no)
  WHERE booked_qty > 0;

-- Open, planned, in-house operations ordered by planned date: serves `planArrears` (QueueRepo.counts),
-- `WorksOrderRepo.arrears`, `WorksOrderRepo.schedule` (open) and `BriefRepo.overloadedDays`
-- without walking historical completed operations in `job_operations_planned_idx`.
CREATE INDEX IF NOT EXISTS job_operations_open_planned_on_idx
  ON job_operations (planned_on, machine_code)
  WHERE completed_at IS NULL
    AND planned_on IS NOT NULL
    AND outside_process_code IS NULL;

-- Specs awaiting approval (`QueueRepo.counts.specsToApprove`), instead of scanning all spec_versions.
CREATE INDEX IF NOT EXISTS spec_versions_to_approve_idx
  ON spec_versions (spec_id, version_no)
  WHERE status IN ('pending', 'unapproved');

-- Confirmed despatches for `despatchesMissingProof` (enables index-only anti-join with despatch_proofs).
CREATE INDEX IF NOT EXISTS despatch_notes_confirmed_idx
  ON despatch_notes (despatch_no)
  WHERE status = 'confirmed';

-- Small partial queue indexes so counts never scan full historical tables as they grow.
CREATE INDEX IF NOT EXISTS spec_samples_pending_idx
  ON spec_samples (id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS purchase_invoices_entered_idx
  ON purchase_invoices (id)
  WHERE status = 'entered';

-- 2. Shop floor tablets (FloorRepo.machine) and Morning Numbers (MorningNumbersRepo)

-- Operations finished on a machine on a plant day (`FloorRepo.machine`).
CREATE INDEX IF NOT EXISTS job_operations_machine_completed_day_idx
  ON job_operations (machine_code, ((completed_at AT TIME ZONE 'America/Vancouver')::date))
  WHERE completed_at IS NOT NULL;

-- Bookings made on a plant day (`FloorRepo.machine`) and across all bookings in a date range
-- (`MorningNumbersRepo.get` labourHours; `production_bookings_booked_at_idx` excludes corrections).
CREATE INDEX IF NOT EXISTS production_bookings_booked_day_idx
  ON production_bookings (((booked_at AT TIME ZONE 'America/Vancouver')::date), job_operation_id);

CREATE INDEX IF NOT EXISTS production_bookings_booked_at_all_idx
  ON production_bookings (booked_at);

-- Won quotes by decision date (`MorningNumbersRepo.get` won CTE).
CREATE INDEX IF NOT EXISTS quotes_won_decided_idx
  ON quotes (decided_at)
  WHERE status = 'won';

-- 3. Operations brief and CRM tasks (BriefRepo.tasks, QueueRepo.counts.myCrmTasksDue)

-- Open tasks by assignee and due date, plus recently completed tasks by assignee, so `BriefRepo.tasks`
-- can BitmapOr both branches instead of scanning `crm_tasks`.
CREATE INDEX IF NOT EXISTS crm_tasks_assignee_open_due_idx
  ON crm_tasks (assigned_to, due_on)
  WHERE completed_at IS NULL;

CREATE INDEX IF NOT EXISTS crm_tasks_assignee_completed_idx
  ON crm_tasks (assigned_to, completed_at DESC)
  WHERE completed_at IS NOT NULL;

-- 4. Stock, parts, pallets, purchasing and sales order lines

-- Active stock boards (`QueueRepo.counts.stockBoardToReorder`), active non-finished material parts
-- (`StockRepo.listParts`, `StockReportRepo.materialStockList`), and parts with min/reorder levels
-- (`StockRepo.minimumStockList`).
CREATE INDEX IF NOT EXISTS parts_stock_board_active_idx
  ON parts (id)
  WHERE kind = 'board' AND is_stock_board AND active;

CREATE INDEX IF NOT EXISTS parts_material_active_idx
  ON parts (kind, part_no)
  WHERE active AND kind <> 'finished';

CREATE INDEX IF NOT EXISTS parts_min_stock_active_idx
  ON parts (part_no)
  WHERE active AND (min_stock > 0 OR reorder_level > 0);

-- Trigram search on active parts (`StockRepo.listParts`, `StockReportRepo.materialStockList`)
-- and customers (`CustomerRepo.list` picker).
CREATE INDEX IF NOT EXISTS parts_search_trgm_idx
  ON parts USING gin (part_no gin_trgm_ops, description gin_trgm_ops)
  WITH (gin_pending_list_limit = 256)
  WHERE active;

CREATE INDEX IF NOT EXISTS customers_search_trgm_idx
  ON customers USING gin (code gin_trgm_ops, name gin_trgm_ops, postcode gin_trgm_ops)
  WITH (gin_pending_list_limit = 256);

-- Open pallets newest first (`StockRepo.listPallets`), by location (`StockRepo.locationStock`),
-- by age (`StockReportRepo.customerStockRetention`), and covering open stock sums by part.
CREATE INDEX IF NOT EXISTS pallets_open_id_desc_idx
  ON pallets (id DESC)
  WHERE quantity > 0;

CREATE INDEX IF NOT EXISTS pallets_open_location_idx
  ON pallets (location_code, id DESC)
  WHERE quantity > 0;

CREATE INDEX IF NOT EXISTS pallets_open_created_idx
  ON pallets (created_at, id)
  WHERE quantity > 0;

CREATE INDEX IF NOT EXISTS pallets_part_open_cover_idx
  ON pallets (part_id, works_order_no) INCLUDE (quantity)
  WHERE quantity > 0;

-- Open PO lines per part (`StockRepo.listParts`, `QueueRepo.counts.stockBoardToReorder`),
-- open POs newest first (`PurchasingRepo.listPurchaseOrders`), and unindexed FK
-- `goods_receipt_lines.po_line_id` used in the correlated invoice lookup of
-- `PurchasingRepo.listPurchaseOrderLines`.
CREATE INDEX IF NOT EXISTS purchase_order_lines_part_open_idx
  ON purchase_order_lines (part_id)
  WHERE status IN ('open', 'part_received');

CREATE INDEX IF NOT EXISTS purchase_orders_open_date_idx
  ON purchase_orders (order_date DESC, po_no DESC)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS goods_receipt_lines_po_line_idx
  ON goods_receipt_lines (po_line_id);

-- Open sales order lines per part (`StockReportRepo.customerStockStatus`, `partFigures`).
CREATE INDEX IF NOT EXISTS sales_order_lines_part_open_idx
  ON sales_order_lines (part_id)
  WHERE status = 'open';

-- Unindexed FK `invoice_lines.despatch_line_id`.
CREATE INDEX IF NOT EXISTS invoice_lines_despatch_line_idx
  ON invoice_lines (despatch_line_id)
  WHERE despatch_line_id IS NOT NULL;

-- 5. Notifications and live-updates trigger maintenance

-- Deleting notifications for a withdrawn comment (`NotificationRepo.withdraw`) and pruning read ones.
CREATE INDEX IF NOT EXISTS notifications_comment_idx
  ON notifications (comment_id)
  WHERE comment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS notifications_user_read_idx
  ON notifications (user_id, read_at)
  WHERE read_at IS NOT NULL;

-- Pruning expired rows from `live_changes` every 64th write transaction (`prune_live_changes`).
CREATE INDEX IF NOT EXISTS live_changes_at_idx
  ON live_changes (at);

-- Compute planner statistics for the new expression indexes right away.
ANALYZE job_operations, production_bookings;
