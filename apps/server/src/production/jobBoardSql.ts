import {
  BOARD_FIGURES,
  BOARD_LAST_DUE_ON,
  boardState,
  OPEN_BOARD_LINES,
} from "../queues/boardSql.ts";
import { PROMISED_AHEAD } from "./boardPromises.ts";
import { placeOf } from "./outworkSql.ts";
import { PARTITION_WITHOUT_PIECES, PIECES_PER_BOX, SECOND_COMPONENT_SHEETS } from "./pieces.ts";
import {
  BOARD_KINDS,
  BOARD_OVERAGE_PCT,
  DECIDED_REST_SHEETS,
  innerBoard,
  NEEDS_BOARD,
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  PRESS_PER_ORDER_SHEET,
} from "./rows.ts";

/**
 * A job's board and where it is (domain `JobBoard`), as one JSON column, for job `w` joined to
 * its part `p` and spec version `v` (`WORKS_ORDER_JOINS`). Null when the spec names no board.
 * A board decision's stock sheet counts as the job's stock sheet. Free stock counts for the job
 * only past what jobs promised the same sheet before it still need (`boardPromises.ts`).
 * Shared by the Production Plan, the machine schedule and the machines' tablets, so all three
 * agree with each other and with the board status (`boardSql.ts`).
 */

/**
 * Sheets job `w`'s main blank needs, as they are bought, held and issued (order sheets):
 * quantity x pieces per box / (number up x press sheets on an order sheet), rounded up, no overs.
 * 0 for a partition with no pieces on file, whose sheets are not known.
 */
export const FIRST_SHEETS = `(CASE WHEN ${PARTITION_WITHOUT_PIECES} THEN 0 ELSE
  ceil(w.quantity * ${PIECES_PER_BOX}
    / (greatest(coalesce(v.number_out_deckle, 1) * coalesce(v.number_out_chop, 1), 1)
       * ${PRESS_PER_ORDER_SHEET})) END)`;

/** The spec `v` names a board: a stock sheet or a grade bought from a supplier. */
const NAMES_BOARD = `(v.id IS NOT NULL AND NOT v.bought_in
  AND (v.stock_board_part_id IS NOT NULL OR v.supplier_material_id IS NOT NULL))`;

export const JOB_BOARD_JSON = `(
  SELECT json_build_object(
    'state', ${boardState("CURRENT_DATE")},
    'source', CASE WHEN jsb.part_id IS NOT NULL THEN 'stock' ELSE 'mill' END,
    'grade', coalesce(jbm.grade, jmm.grade, ''),
    'fluteCode', coalesce(jbm.flute_code, jmm.flute_code),
    'partNo', jbp.part_no,
    'supplierCode', coalesce(jpo.supplier_code, jsu.code),
    'supplierName', coalesce(jpo.supplier_name, jsu.name),
    'poNo', jpo.po_no,
    'dueOn', CASE WHEN b.on_order > 0 THEN b.due_on::text END,
    'lastDueOn', CASE WHEN b.on_order > 0 THEN ${BOARD_LAST_DUE_ON}::text END,
    'sheetsRequired', jr.sheets,
    'sheetsToIssue', (ceil((jr.sheets - ${DECIDED_REST_SHEETS}) * (100 + ${BOARD_OVERAGE_PCT}) / 100)
                      + ${DECIDED_REST_SHEETS})::int,
    'sheetWidth16ths', coalesce(jsb.sheet_width, ${ORDER_SHEET_WIDTH}),
    'sheetLength16ths', coalesce(jsb.sheet_length, ${ORDER_SHEET_LENGTH}),
    'onOrderQty', b.on_order, 'heldQty', b.held, 'issuedQty', b.issued,
    'stockQty', greatest(jfs.qty - jpa.sheets, 0),
    'promisedQty', least(jfs.qty, jpa.sheets),
    'locations', coalesce(CASE WHEN b.held > 0 THEN jhl.locs ELSE jfs.locs END, '{}'),
    'inStock', NOT ${NEEDS_BOARD} OR b.issued > 0
               OR b.held + greatest(jfs.qty - jpa.sheets, 0) >= greatest(jr.sheets, 1))
  -- The item's stock sheet, else one a board decision chose (with its size and sheets).
  FROM (
    SELECT coalesce(v.stock_board_part_id, jbd.stock_part_id) AS part_id,
           CASE WHEN v.stock_board_part_id IS NULL THEN jbd.sheets END AS sheets,
           CASE WHEN v.stock_board_part_id IS NULL THEN jbd.sheet_deckle_16ths END AS sheet_width,
           CASE WHEN v.stock_board_part_id IS NULL THEN jbd.sheet_chop_16ths END AS sheet_length
    FROM (SELECT NULL) one
    LEFT JOIN LATERAL (
      SELECT bdd.stock_part_id, bdd.sheets, bdd.sheet_deckle_16ths, bdd.sheet_chop_16ths
      FROM board_decisions bdd
      WHERE bdd.wo_no = w.wo_no AND bdd.choice = 'stock'
        AND bdd.status IN ('decided', 'processed')
      ORDER BY bdd.id DESC LIMIT 1) jbd ON true
  ) jsb
  CROSS JOIN LATERAL (
    SELECT (coalesce(jsb.sheets + ${DECIDED_REST_SHEETS}, ${FIRST_SHEETS}) + ${SECOND_COMPONENT_SHEETS})::int AS sheets
  ) jr
  LEFT JOIN parts jbp ON jbp.id = jsb.part_id
  LEFT JOIN materials jbm ON jbm.id = jbp.material_id
  LEFT JOIN supplier_materials jsm ON jsm.id = v.supplier_material_id
  LEFT JOIN materials jmm ON jmm.id = jsm.material_id
  LEFT JOIN suppliers jsu ON jsu.code = jsm.supplier_code
  ${BOARD_FIGURES}
  LEFT JOIN LATERAL (
    SELECT jl.po_no, jpp.supplier_code, jps.name AS supplier_name
    FROM purchase_order_lines jl
    JOIN purchase_orders jpp ON jpp.po_no = jl.po_no
    JOIN suppliers jps ON jps.code = jpp.supplier_code
    WHERE jl.id IN (SELECT bol.id ${OPEN_BOARD_LINES})
    ORDER BY jl.due_on NULLS LAST, jl.po_no LIMIT 1
  ) jpo ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(g.q), 0)::float8 AS qty,
           array_agg(g.loc ORDER BY g.q DESC, g.loc) AS locs
    FROM (SELECT fp.location_code AS loc, sum(fp.quantity) AS q FROM pallets fp
          WHERE fp.part_id = jsb.part_id AND fp.works_order_no IS NULL
            AND fp.quantity > 0 AND fp.not_as_ordered IS NULL
          GROUP BY fp.location_code) g
  ) jfs
  CROSS JOIN LATERAL (
    SELECT CASE WHEN jfs.qty > 0 THEN ${PROMISED_AHEAD("jsb.part_id")} ELSE 0 END AS sheets
  ) jpa
  CROSS JOIN LATERAL (
    SELECT array_agg(g.loc ORDER BY g.q DESC, g.loc) AS locs
    FROM (SELECT hp.location_code AS loc, sum(hp.quantity) AS q
          FROM pallets hp JOIN parts hpp ON hpp.id = hp.part_id
          WHERE hp.works_order_no = w.wo_no AND hp.quantity > 0 AND hpp.kind IN ${BOARD_KINDS}
            AND hp.not_as_ordered IS NULL AND NOT ${innerBoard("hpp")}
          GROUP BY hp.location_code) g
  ) jhl
  WHERE ${NAMES_BOARD})`;

/** Job `w`'s machines in route order, e.g. "JLP GL1"; a supplier's step is "outwork". */
export const ROUTE_TEXT = `coalesce((
  SELECT string_agg(${placeOf("ro")}, ' ' ORDER BY ro.seq) FROM job_operations ro
  WHERE ro.wo_no = w.wo_no), '')`;
