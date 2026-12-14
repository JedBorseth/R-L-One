-- Job board proposals (go-live questionnaire U1 and U2, 2026-12-14): RL One proposes a board
-- PO line for each job that needs sheets and a buyer confirms. The proposal orders exactly the
-- sheets the job needs and shows hints; these supplier settings feed the hints.
--
-- board_min_msf: the supplier's order minimum, in MSF (the owner: "minimum which is 5MSF").
-- board_small_order_premium: what the supplier charges on an order under that minimum ($ per
--   order); NULL when not known ("some orders can be done smaller but there is usually a
--   premium price").
-- board_tolerance_pct: how far the supplier may ship over or under the quantity ordered
--   ("supplier could ship plus or minus 10%"). Information only: printed on the proposal and in
--   the PO notes.

ALTER TABLE suppliers
  ADD COLUMN board_min_msf numeric(10, 3) NOT NULL DEFAULT 5 CHECK (board_min_msf >= 0),
  ADD COLUMN board_small_order_premium numeric(12, 2) CHECK (board_small_order_premium >= 0),
  ADD COLUMN board_tolerance_pct numeric(5, 2) NOT NULL DEFAULT 10
    CHECK (board_tolerance_pct BETWEEN 0 AND 100);

-- The board-to-order list looks up each open job's board PO lines.
CREATE INDEX purchase_order_lines_wo_idx ON purchase_order_lines (works_order_no)
  WHERE works_order_no IS NOT NULL;
