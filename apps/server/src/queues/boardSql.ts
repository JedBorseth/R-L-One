import { dueBack, IN_HOUSE } from "../production/outworkSql.ts";
import {
  BOARD_KINDS,
  DECIDED_REST_SHEETS,
  DECIDED_STOCK_PART,
  innerBoard,
  NEEDS_BOARD,
  OUTER_BOARD_ISSUED,
  RACK_TRIM,
} from "../production/rows.ts";
import { stepDone } from "../production/stepSql.ts";
import { EXPECTED_ON } from "../purchasing/expectedOn.ts";

export { DECIDED_STOCK_PART };

/**
 * Where a job's board is, worked out from its POs, pallets and issues. Used by the board
 * status (`QueueRepo.boardStatus`), the dashboard's queues and the pallet list's "board to
 * issue" filter, so all three agree.
 */

const boardHeld = (which = "") => `coalesce((
    SELECT sum(bpl.quantity) FROM pallets bpl JOIN parts bpp ON bpp.id = bpl.part_id
    WHERE bpl.works_order_no = w.wo_no AND bpl.quantity > 0 AND bpl.not_as_ordered IS NULL
      AND bpp.kind IN ${BOARD_KINDS}${which}), 0)::float8`;

/** Board and roll held on open pallets for job `w`, less sheets set aside as not as ordered. */
export const BOARD_HELD = boardHeld();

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

export const BOARD_DUE_ON = `(SELECT min(${EXPECTED_ON("bol")}) ${OPEN_BOARD_LINES})`;

/** The day the last of the board on order for job `w` is expected. */
export const BOARD_LAST_DUE_ON = `(SELECT max(${EXPECTED_ON("bol")}) ${OPEN_BOARD_LINES})`;

/**
 * The purchase orders with board for job `w`, as `OPEN_BOARD_LINES` counts them but received
 * ones too (not cancelled), oldest first: where the job page links its board.
 */
export const BOARD_PO_NOS = `coalesce((
    SELECT json_agg(DISTINCT bol.po_no ORDER BY bol.po_no)
    FROM purchase_order_lines bol JOIN parts bop ON bop.id = bol.part_id
    WHERE bol.status <> 'cancelled' AND bop.kind IN ${BOARD_KINDS}
      AND ((bol.works_order_no = w.wo_no AND bol.job_operation_id IS NULL)
           OR (w.sales_order_line_id IS NOT NULL
               AND bol.sales_order_line_id = w.sales_order_line_id))), '[]'::json)`;

/**
 * The `JobBoardState` of job `w` (joined to its part `p` and spec version `v`), given the
 * lateral `b` with `issued`, `held`, `on_order` and `due_on`, and `today` as an SQL date.
 */
export const boardState = (today: string) => `
  CASE WHEN NOT ${NEEDS_BOARD} THEN 'not_needed'
       WHEN b.issued > 0 OR ${RACK_TRIM} THEN 'issued'
       WHEN b.held > 0 THEN 'received'
       WHEN b.on_order > 0 AND b.due_on < ${today} THEN 'late'
       WHEN b.on_order > 0 THEN 'ordered'
       WHEN v.stock_board_part_id IS NOT NULL
            OR (${DECIDED_STOCK_PART} IS NOT NULL AND ${DECIDED_REST_SHEETS} = 0)
         THEN 'from_stock'
       ELSE 'to_order' END`;

/**
 * The lateral `b` that `boardState` reads, for job `w` (with `v` as above). A laminated job's
 * inner sleeves do not count as its board being in or issued: it still needs its outer's.
 */
export const BOARD_FIGURES = `
  CROSS JOIN LATERAL (
    SELECT ${OUTER_BOARD_ISSUED} AS issued,
           ${boardHeld(` AND NOT ${innerBoard("bpp")}`)} AS held, ${BOARD_ON_ORDER} AS on_order,
           ${BOARD_DUE_ON} AS due_on
  ) b`;

/** Outstanding jobs `w` (with `p`, `v` and `b` as above). */
export const BOARD_JOBS_FROM = `
  works_orders w
  JOIN parts p ON p.id = w.part_id
  LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  ${BOARD_FIGURES}`;

/**
 * Pallet `alias` is board held for an open or in-progress job that has had no board issued:
 * in, and waiting to go to its job.
 */
export const BOARD_TO_ISSUE = (alias: string) => `(
  ${alias}.quantity > 0 AND ${alias}.not_as_ordered IS NULL
  AND EXISTS (SELECT 1 FROM parts tip WHERE tip.id = ${alias}.part_id AND tip.kind IN ${BOARD_KINDS})
  AND EXISTS (
    SELECT 1 FROM works_orders w
    JOIN parts p ON p.id = w.part_id
    LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
    WHERE w.wo_no = ${alias}.works_order_no AND w.status IN ('open', 'in_progress')
      AND ${OUTER_BOARD_ISSUED} <= 0))`;

/** How many of the plant's working days before it is used board is wanted in. */
const BOARD_LEAD_DAYS = `coalesce((SELECT ps.board_lead_days FROM planning_settings ps
    WHERE ps.id = 1), 3)`;

/**
 * The day of job `w`'s first step not done yet that has a date; null when none has one. A step a
 * supplier does has no planned day: its board is wanted `BOARD_LEAD_DAYS` before the work is due
 * back or, while it is not on order, before our first planned step after it.
 */
const FIRST_PLANNED_ON = `(SELECT min(CASE
      WHEN o.outside_process_code IS NULL THEN o.planned_on
      ELSE plant_working_days_before(
        coalesce(${dueBack("o")},
                 (SELECT min(n.planned_on) FROM job_operations n
                  WHERE n.wo_no = o.wo_no AND n.seq > o.seq AND n.completed_at IS NULL
                    AND n.outside_process_code IS NULL)),
        ${BOARD_LEAD_DAYS}) END)
    FROM job_operations o WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL)`;

/**
 * The day job `w` runs: its first step of ours still to do that is planned; null when none is.
 * What domain `arrivesAfterRun` compares its board's due date with.
 */
export const JOB_RUNS_ON = `(SELECT min(o.planned_on) FROM job_operations o
    WHERE o.wo_no = w.wo_no AND ${IN_HOUSE} AND NOT ${stepDone("o")})`;

/**
 * The customer's due date for job `w`: its order line's (`l`, `sales_order_lines`, joined on
 * `w.sales_order_line_id`), else the job's own for a job with no order.
 */
export const CUSTOMER_DUE_ON = `coalesce(l.due_on, w.due_on)`;

/**
 * When job `w`'s board is needed, one rule for Board to order and Board decisions (Trello card
 * 112): the board required date the order was entered with, else the day of its first step with
 * a date, outside work included (`FIRST_PLANNED_ON`), else an estimate: `planning_settings.board_lead_days` of the plant's
 * working days before the customer's due date (`plant_working_days_before`, migration
 * `20270209171303`). Needs `l` joined, as `CUSTOMER_DUE_ON` does.
 */
export const BOARD_NEEDED_BY = `coalesce(w.board_required_on, ${FIRST_PLANNED_ON},
    plant_working_days_before(${CUSTOMER_DUE_ON},
      ${BOARD_LEAD_DAYS}))`;

/** True when `BOARD_NEEDED_BY` is the estimate: no board required date, and nothing planned. */
export const BOARD_NEEDED_ESTIMATED = `(w.board_required_on IS NULL AND ${FIRST_PLANNED_ON} IS NULL)`;

/**
 * Job `w` is cut from a roll someone planned for it or issued to it, so it is not waiting for
 * sheets to be bought. Rolls are kept in pounds, not sheets, so they are not part of the cover.
 */
export const ROLL_FOR_JOB = `(EXISTS (SELECT 1 FROM job_rolls jr
    WHERE jr.wo_no = w.wo_no AND jr.used_at IS NULL)
  OR coalesce((SELECT sum(ri.quantity) FROM material_issues ri JOIN parts rp ON rp.id = ri.part_id
    WHERE ri.wo_no = w.wo_no AND rp.kind = 'roll'), 0) > 0)`;

/** Anything is on a PO for job `w`'s order line: what it makes is bought, not its board. */
export const BOUGHT_WHOLE = `EXISTS (
    SELECT 1 FROM purchase_order_lines pol
    WHERE pol.status <> 'cancelled' AND w.sales_order_line_id IS NOT NULL
      AND pol.sales_order_line_id = w.sales_order_line_id)`;
