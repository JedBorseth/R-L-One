import {
  type IsoDate,
  STOCK_ON_ORDER_LIMIT,
  type StockOnOrder,
  StockOnOrderLine,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { HELD_QTY, USED_QTY } from "../production/kitRows.ts";
import {
  HAS_SECOND_COMPONENT,
  PIECES_PER_BOX,
  SECOND_COMPONENT_SHEETS,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
} from "../production/pieces.ts";
import {
  BOARD_KINDS,
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  PRESS_PER_ORDER_SHEET,
} from "../production/rows.ts";
import { decodeJsonRows } from "../shared/JsonRows.ts";

/**
 * Purchase order lines `l` (of order `po`) for stock still to come: not fully received, closed
 * or cancelled. Left out: lines that buy no stock (no part), sundries for no job, and work a
 * supplier does, exactly the lines `OutworkRepo.list` shows (a job's outside steps, items bought
 * whole for an order line).
 */
const STOCK_LINES_WHERE = `l.status IN ('open', 'part_received') AND l.received_qty < l.quantity
  AND l.part_id IS NOT NULL
  AND l.job_operation_id IS NULL
  AND NOT (po.type = 'back_to_back' AND l.sales_order_line_id IS NOT NULL)
  AND po.category <> 'out_work'
  AND (po.category <> 'sundries' OR l.works_order_no IS NOT NULL)`;

/**
 * The spec `v` has a second component cut from a sheet of another size, so each component's
 * board is counted apart. With one sheet size for both, their board is one pile.
 */
const TWO_SHEETS = `(${HAS_SECOND_COMPONENT}
  AND (${SECOND_SHEET_DECKLE}, ${SECOND_SHEET_CHOP})
      IS DISTINCT FROM (${ORDER_SHEET_WIDTH}, ${ORDER_SHEET_LENGTH}))`;

/** Board part `alias` is the second component's sheet. */
const isSecondSheet = (alias: string) =>
  `(${alias}.deckle_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_DECKLE}
    AND ${alias}.chop_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_CHOP})`;

/** Board `alias` counts towards what line part `pt` is for: the same component's sheet. */
const samePile = (alias: string) =>
  `(NOT b.two_sheets OR ${isSecondSheet(alias)} = ${isSecondSheet("pt")})`;

/**
 * Sheets of the first component: pieces over the number up and the press sheets on each order
 * sheet, plus a laminated box's sleeves.
 */
const FIRST_SHEETS = `(ceil(w.quantity * ${PIECES_PER_BOX}
    / (greatest(coalesce(v.number_out_deckle, 1) * coalesce(v.number_out_chop, 1), 1)
       * ${PRESS_PER_ORDER_SHEET}))
  + CASE WHEN coalesce(v.inner_sleeve, false) THEN ceil(w.quantity) ELSE 0 END)`;

/**
 * What job `w` needs of line part `pt` and what it has (issued to it, or held for it), as
 * `n.need` and `n.have`. `need` is null when nothing says how much the job needs (a part a buyer
 * put on the PO for it): then it waits until the line itself arrives. Board of its stock sheet
 * that is free counts as had, as `JobBoard.inStock` has it.
 */
const NEED_JOINS = `
  LEFT JOIN kit_job_components k ON k.kit_wo_no = w.wo_no AND k.part_id = pt.id
  CROSS JOIN LATERAL (
    SELECT pt.kind IN ${BOARD_KINDS} AND v.id IS NOT NULL AND NOT v.bought_in AS is_board,
           coalesce(${TWO_SHEETS}, false) AS two_sheets
  ) b
  LEFT JOIN LATERAL (
    SELECT coalesce(v.stock_board_part_id, bd.stock_part_id) AS part_id,
           CASE WHEN v.stock_board_part_id IS NULL THEN bd.sheets END AS sheets
    FROM (SELECT NULL) one
    LEFT JOIN LATERAL (
      SELECT bdd.stock_part_id, bdd.sheets FROM board_decisions bdd
      WHERE bdd.wo_no = w.wo_no AND bdd.choice = 'stock' AND bdd.status IN ('decided', 'processed')
      ORDER BY bdd.id DESC LIMIT 1) bd ON true
  ) ss ON b.is_board AND NOT (b.two_sheets AND ${isSecondSheet("pt")})
  LEFT JOIN LATERAL (
    SELECT CASE
             WHEN k.part_id IS NOT NULL THEN ceil(w.quantity * k.qty_per_kit)
             WHEN NOT b.is_board THEN NULL
             WHEN ss.sheets IS NOT NULL THEN ss.sheets
             WHEN b.two_sheets AND ${isSecondSheet("pt")} THEN ${SECOND_COMPONENT_SHEETS}
             WHEN b.two_sheets THEN ${FIRST_SHEETS}
             ELSE ${FIRST_SHEETS} + ${SECOND_COMPONENT_SHEETS}
           END AS need,
           CASE
             WHEN k.part_id IS NOT NULL THEN ${USED_QTY} + ${HELD_QTY}
             WHEN b.is_board THEN
               coalesce((SELECT sum(i.quantity) FROM material_issues i
                         JOIN parts ip ON ip.id = i.part_id
                         WHERE i.wo_no = w.wo_no AND ip.kind IN ${BOARD_KINDS}
                           AND ${samePile("ip")}), 0)
               + coalesce((SELECT sum(hp.quantity) FROM pallets hp
                           JOIN parts hpp ON hpp.id = hp.part_id
                           WHERE hp.works_order_no = w.wo_no AND hp.quantity > 0
                             AND hpp.kind IN ${BOARD_KINDS} AND ${samePile("hpp")}), 0)
               + coalesce((SELECT sum(fp.quantity) FROM pallets fp
                           WHERE fp.part_id = ss.part_id AND fp.works_order_no IS NULL
                             AND fp.quantity > 0), 0)
           END AS have
  ) n ON w.wo_no IS NOT NULL`;

/**
 * The job still needs the line. A line all but the supplier's tolerance of which is in does not
 * hold its job up, as Board to order counts a short delivery.
 */
const WAITING = `coalesce(w.status IN ('open', 'in_progress')
  AND l.received_qty < l.quantity * (1 - s.board_tolerance_pct / 100.0)
  AND (n.need IS NULL OR n.have < n.need), false)`;

const decodeRow = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      lines: Schema.Unknown,
      total: Schema.Int,
      waitingJobs: Schema.Array(Schema.Int),
    }),
  ),
);
const decodeLines = decodeJsonRows(StockOnOrderLine);

/**
 * The planning page's "On order" view: stock bought that has not arrived, the jobs it is for,
 * and which jobs cannot run until it does.
 */
export class StockOnOrderRepo extends Context.Service<
  StockOnOrderRepo,
  { readonly list: (asOf: IsoDate) => Effect.Effect<StockOnOrder> }
>()("rl-one/queues/StockOnOrderRepo") {
  static readonly layer = Layer.effect(
    StockOnOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = Effect.fn("StockOnOrderRepo.list")(function* (asOf: IsoDate) {
        // `x`: every line with its job and whether it waits; the names are read only for the
        // lines listed.
        const [row] = yield* sql`
          WITH x AS MATERIALIZED (
            SELECT l.id, l.po_no, l.line_no, l.part_id, l.due_on, w.wo_no, w.status,
                   wt.waiting, st.machine_code, st.planned_on,
                   wt.waiting AND st.planned_on IS NOT NULL
                     AND (l.due_on IS NULL OR st.planned_on < l.due_on
                          OR (l.due_on < ${asOf}::date AND st.planned_on <= ${asOf}::date))
                     AS runs_before
            FROM purchase_order_lines l
            JOIN purchase_orders po ON po.po_no = l.po_no
            JOIN suppliers s ON s.code = po.supplier_code
            JOIN parts pt ON pt.id = l.part_id
            -- The job it was bought for, else its order line's (as the board status counts it).
            LEFT JOIN works_orders lw ON l.works_order_no IS NULL
                                     AND lw.sales_order_line_id = l.sales_order_line_id
            LEFT JOIN works_orders w ON w.wo_no = coalesce(l.works_order_no, lw.wo_no)
            LEFT JOIN parts jp ON jp.id = w.part_id
            LEFT JOIN spec_versions v ON v.id = jp.spec_version_id
            ${sql.literal(NEED_JOINS)}
            CROSS JOIN LATERAL (SELECT ${sql.literal(WAITING)} AS waiting) wt
            LEFT JOIN LATERAL (
              SELECT o.machine_code, o.planned_on FROM job_operations o
              WHERE o.wo_no = w.wo_no AND w.status IN ('open', 'in_progress')
                AND o.completed_at IS NULL AND o.outside_process_code IS NULL
              ORDER BY o.planned_on NULLS LAST, o.seq LIMIT 1
            ) st ON true
            WHERE ${sql.literal(STOCK_LINES_WHERE)}
          )
          SELECT (SELECT count(*)::int FROM x) AS total,
                 ARRAY(SELECT DISTINCT x.wo_no FROM x WHERE x.waiting AND x.status = 'open'
                       ORDER BY x.wo_no) AS "waitingJobs",
                 coalesce((SELECT json_agg(r.line ORDER BY r.place) FROM (
                   SELECT t.place, json_build_object(
                     'poLineId', t.id, 'poNo', t.po_no, 'lineNo', t.line_no,
                     'supplierCode', s.code, 'supplierName', s.name,
                     'kind', pt.kind, 'partNo', pt.part_no,
                     'description', coalesce(nullif(l.description, ''), nullif(pt.description, ''),
                                             pv.description, ''),
                     'deckle16ths', pt.deckle_16ths, 'chop16ths', pt.chop_16ths,
                     'grade', coalesce(m.grade, ''), 'fluteCode', m.flute_code,
                     'unitCode', l.unit_code, 'quantity', l.quantity::float8,
                     'receivedQty', l.received_qty::float8,
                     'outstandingQty', (l.quantity - l.received_qty)::float8,
                     'dueOn', t.due_on::text,
                     'late', coalesce(t.due_on < ${asOf}::date, false),
                     'customerCode', c.code, 'customerName', c.name,
                     'orderNo', so.order_no,
                     'customerPo', coalesce(nullif(sol.customer_po, ''), so.customer_po, ''),
                     'job', CASE WHEN w.wo_no IS NOT NULL THEN json_build_object(
                       'woNo', w.wo_no, 'status', w.status, 'partNo', jp.part_no,
                       'description', coalesce(nullif(sol.description, ''),
                                               nullif(jp.description, ''), jv.description, ''),
                       'dueOn', w.due_on::text, 'nextMachineCode', t.machine_code,
                       'nextPlannedOn', t.planned_on::text, 'waiting', t.waiting,
                       'runsBeforeStock', t.runs_before) END) AS line
                   FROM (
                     SELECT x.*, row_number() OVER (
                              ORDER BY x.runs_before DESC, x.due_on NULLS LAST, x.po_no, x.line_no)
                              AS place
                     FROM x ORDER BY place LIMIT ${STOCK_ON_ORDER_LIMIT}
                   ) t
                   JOIN purchase_order_lines l ON l.id = t.id
                   JOIN purchase_orders po ON po.po_no = t.po_no
                   JOIN suppliers s ON s.code = po.supplier_code
                   JOIN parts pt ON pt.id = t.part_id
                   LEFT JOIN materials m ON m.id = pt.material_id
                   LEFT JOIN spec_versions pv ON pv.id = pt.spec_version_id
                   LEFT JOIN works_orders w ON w.wo_no = t.wo_no
                   LEFT JOIN parts jp ON jp.id = w.part_id
                   LEFT JOIN spec_versions jv ON jv.id = jp.spec_version_id
                   LEFT JOIN sales_order_lines sol
                     ON sol.id = coalesce(w.sales_order_line_id, l.sales_order_line_id)
                   -- A job for stock is for no order, whatever else its PO was raised for.
                   LEFT JOIN sales_orders so ON so.order_no = coalesce(
                     sol.order_no, CASE WHEN w.wo_no IS NULL THEN po.sales_order_no END)
                   LEFT JOIN customers c
                     ON c.code = coalesce(so.customer_code, jp.customer_code)
                 ) r), '[]'::json) AS lines
        `.pipe(Effect.flatMap(decodeRow), Effect.orDie);
        return {
          lines: yield* decodeLines(row!.lines),
          total: row!.total,
          waitingJobs: row!.waitingJobs,
        };
      });

      return StockOnOrderRepo.of({ list });
    }),
  );
}
