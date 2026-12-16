import { BOARD_ISSUED, BOARD_KINDS, NEEDS_BOARD } from "../production/rows.ts";

/**
 * Where a job's board is, worked out from its POs, pallets and issues. Used by the board
 * status (`QueueRepo.boardStatus`), the dashboard's queues and the pallet list's "board to
 * issue" filter, so all three agree.
 */

/** Board and roll held on open pallets for job `w`. */
export const BOARD_HELD = `coalesce((
    SELECT sum(bpl.quantity) FROM pallets bpl JOIN parts bpp ON bpp.id = bpl.part_id
    WHERE bpl.works_order_no = w.wo_no AND bpl.quantity > 0 AND bpp.kind IN ${BOARD_KINDS}), 0)::float8`;

/**
 * Open board PO lines for job `w`: ordered for the job (not one of its outwork steps), or for
 * its order line, as Board to order counts them.
 */
export const OPEN_BOARD_LINES = `
    FROM purchase_order_lines bol JOIN parts bop ON bop.id = bol.part_id
    WHERE bol.status IN ('open', 'part_received') AND bop.kind IN ${BOARD_KINDS}
      AND ((bol.works_order_no = w.wo_no AND bol.job_operation_id IS NULL)
           OR (w.sales_order_line_id IS NOT NULL
               AND bol.sales_order_line_id = w.sales_order_line_id))`;

export const BOARD_ON_ORDER = `coalesce((
    SELECT sum(greatest(bol.quantity - bol.received_qty, 0)) ${OPEN_BOARD_LINES}), 0)::float8`;

export const BOARD_DUE_ON = `(SELECT min(bol.due_on) ${OPEN_BOARD_LINES})`;

/**
 * The stock board part a board decision chose for job `w` (decided or processed), else null:
 * the job is cut from that stock sheet instead of board bought for it.
 */
export const DECIDED_STOCK_PART = `(
    SELECT bdd.stock_part_id FROM board_decisions bdd
    WHERE bdd.wo_no = w.wo_no AND bdd.choice = 'stock' AND bdd.status IN ('decided', 'processed')
    ORDER BY bdd.id DESC LIMIT 1)`;

/**
 * The `JobBoardState` of job `w` (joined to its part `p` and spec version `v`), given the
 * lateral `b` with `issued`, `held`, `on_order` and `due_on`, and `today` as an SQL date.
 */
export const boardState = (today: string) => `
  CASE WHEN NOT ${NEEDS_BOARD} THEN 'not_needed'
       WHEN b.issued > 0 THEN 'issued'
       WHEN b.held > 0 THEN 'received'
       WHEN b.on_order > 0 AND b.due_on < ${today} THEN 'late'
       WHEN b.on_order > 0 THEN 'ordered'
       WHEN v.stock_board_part_id IS NOT NULL OR ${DECIDED_STOCK_PART} IS NOT NULL
         THEN 'from_stock'
       ELSE 'to_order' END`;

/** The lateral `b` that `boardState` reads, for job `w`. */
export const BOARD_FIGURES = `
  CROSS JOIN LATERAL (
    SELECT ${BOARD_ISSUED} AS issued, ${BOARD_HELD} AS held, ${BOARD_ON_ORDER} AS on_order,
           ${BOARD_DUE_ON} AS due_on
  ) b`;

/** Outstanding jobs `w` (with `p`, `v` and `b` as above). */
export const BOARD_JOBS_FROM = `
  works_orders w
  JOIN parts p ON p.id = w.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  ${BOARD_FIGURES}`;

/**
 * Pallet `alias` is board held for an open or in-progress job that has had no board issued:
 * in, and waiting to go to its job.
 */
export const BOARD_TO_ISSUE = (alias: string) => `(
  ${alias}.quantity > 0
  AND EXISTS (SELECT 1 FROM parts tip WHERE tip.id = ${alias}.part_id AND tip.kind IN ${BOARD_KINDS})
  AND EXISTS (
    SELECT 1 FROM works_orders w
    WHERE w.wo_no = ${alias}.works_order_no AND w.status IN ('open', 'in_progress')
      AND ${BOARD_ISSUED} <= 0))`;
