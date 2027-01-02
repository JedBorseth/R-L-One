import {
  BUSINESS_TIME_ZONE,
  JobOperation,
  JobReceipt,
  MaterialIssue,
  ProductionBooking,
  RECEIPT_TOLERANCE_PCT,
  WorksOrderSummary,
} from "@rl-one/domain";
import { handWorkCapabilities } from "@rl-one/domain/literals";
import * as Schema from "effect/Schema";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import { HAS_SHIPPED } from "../shared/cancelledShipments.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { WHOLE_ITEM_PO } from "./outworkSql.ts";
import {
  HAS_SECOND_COMPONENT,
  INNER_SLEEVE_SHEETS,
  PARTITION_WITHOUT_PIECES,
  PIECES_PER_BOX,
  SECOND_COMPONENT_SHEETS,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
} from "./pieces.ts";
import { JOB_STEP_JSON, NEXT_PLACE } from "./stepSql.ts";

/**
 * SQL select lists and row readers shared by the production services. Each select list
 * matches the domain schema it is read as.
 */

/** Quantity still to make on an operation `o`. */
const REMAINING = "greatest(o.planned_qty - o.booked_qty - o.scrapped_qty, 0)";

/** The work centre of operation `o` does only hand work (`isHandWork` in the domain). */
export const HAND_WORK = `coalesce((
  SELECT hm.capabilities <> '{}'
         AND hm.capabilities <@ ARRAY[${handWorkCapabilities.map((c) => `'${c}'`).join(", ")}]::text[]
  FROM machines hm WHERE hm.code = o.machine_code), false)`;

/** An outside process code of step `step` in words. */
const outsideProcessName = (step: string) => `(
  SELECT coalesce(nullif(xp.description, ''), xp.code) FROM reference_codes xp
  WHERE xp.kind = 'outside_process' AND xp.code = ${step}.outside_process_code)`;
export const OUTSIDE_PROCESS = outsideProcessName("o");

/**
 * The outside work the quote priced for operation `o` (`spec_versions.outside_work`): the item's
 * outside work of its process, the first of them for the job's first such step, the second for
 * the next. `version` is the item version's id.
 */
export const quotedWorkSql = (version: string) => `(
  SELECT q.work FROM spec_versions qv
  CROSS JOIN LATERAL (
    SELECT x.work, row_number() OVER (ORDER BY x.n) AS nth
    FROM jsonb_array_elements(qv.outside_work) WITH ORDINALITY x (work, n)
    WHERE x.work ->> 'process' = o.outside_process_code) q
  WHERE qv.id = ${version}
    AND q.nth = 1 + (SELECT count(*) FROM job_operations qo
                     WHERE qo.wo_no = o.wo_no AND qo.seq < o.seq
                       AND qo.outside_process_code = o.outside_process_code))`;

/** A quote's words for outside work say what it is, and carry no money. */
const NAMES_THE_WORK = (label: string) =>
  `${label} !~ '[$]' AND lower(btrim(${label})) <> 'outside work'`;

/**
 * What a supplier does on operation `o`: the quote's own words for it ("Wax coating"), else the
 * outside process. A name with money typed in it stays off the floor.
 */
export const OUTSIDE_WORK = `(CASE WHEN o.outside_process_code IS NOT NULL THEN coalesce(
  (SELECT nullif(btrim(named.label), '') FROM (
     SELECT ${quotedWorkSql(`(
       SELECT wp.spec_version_id FROM works_orders ww JOIN parts wp ON wp.id = ww.part_id
       WHERE ww.wo_no = o.wo_no)`)} ->> 'label' AS label) named
   WHERE ${NAMES_THE_WORK("named.label")}),
  ${OUTSIDE_PROCESS}) END)`;

/** The same on step `ro` of item version `v`'s route, before there is a job. */
export const ROUTE_OUTSIDE_WORK = `(CASE WHEN ro.outside_process_code IS NOT NULL THEN coalesce(
  (SELECT nullif(btrim(q.label), '') FROM (
     SELECT x.work ->> 'label' AS label, row_number() OVER (ORDER BY x.n) AS nth
     FROM jsonb_array_elements(v.outside_work) WITH ORDINALITY x (work, n)
     WHERE x.work ->> 'process' = ro.outside_process_code) q
   WHERE q.nth = 1 + (SELECT count(*) FROM spec_route_ops ro2
                      WHERE ro2.spec_version_id = ro.spec_version_id AND ro2.seq < ro.seq
                        AND ro2.outside_process_code = ro.outside_process_code)
     AND ${NAMES_THE_WORK("q.label")}),
  ${outsideProcessName("ro")}) END)`;

/** Crew-hours still to do here on an operation `o`. */
export const ESTIMATED_HOURS = `(CASE WHEN o.completed_at IS NOT NULL
    OR o.outside_process_code IS NOT NULL THEN 0
  ELSE o.setup_minutes / 60.0
       + CASE WHEN o.run_speed > 0 THEN ${REMAINING} / o.run_speed * o.operators ELSE 0 END
  END)::float8`;

/** Crew-hours of the whole of operation `o`, whatever is booked on it. */
export const WHOLE_HOURS = `(CASE WHEN o.outside_process_code IS NOT NULL THEN 0
  ELSE o.setup_minutes / 60.0
       + CASE WHEN o.run_speed > 0 THEN o.planned_qty / o.run_speed * o.operators ELSE 0 END
  END)::float8`;

/**
 * Standard labour hours of crew booking `b` on operation `o`, so nobody times the crew (go-live
 * questionnaire P10).
 */
const CREW_HOURS = `(CASE WHEN o.run_speed > 0 THEN b.crew_size * b.good_qty / o.run_speed ELSE 0 END)`;

/**
 * Crew-hours of setup and running on booking `b` of operation `o`, counted as `ESTIMATED_HOURS`
 * counts the plan's: a crew booking at its standard hours, the others at the time booked.
 */
export const BOOKED_HOURS = `(CASE WHEN b.crew_size IS NOT NULL THEN ${CREW_HOURS}
  ELSE b.setup_hours + b.run_hours * greatest(o.operators, 1) END)`;

/**
 * What has reached operation `o` to run (OrderlineBOX's loaded quantity): nothing until its
 * job's sheet is printed, then the planned quantity on the piece's first step and, on a later
 * step, the good quantity booked on the step before it of the same piece (a step done outside
 * counts what came back).
 */
export const LOADED_QTY = `(CASE
  WHEN NOT EXISTS (SELECT 1 FROM works_orders lw
                   WHERE lw.wo_no = o.wo_no AND lw.job_sheet_printed_at IS NOT NULL) THEN 0
  ELSE coalesce((SELECT lp.booked_qty FROM job_operations lp
                 WHERE lp.wo_no = o.wo_no AND lp.piece = o.piece AND lp.seq < o.seq
                 ORDER BY lp.seq DESC LIMIT 1), o.planned_qty)
END)::float8`;

/**
 * Operation `o` is bookable as OrderlineBOX has it: the job sheet is printed, the job and the
 * step are open, the step is run here and something is loaded on it.
 */
export const BOOKABLE = `(o.completed_at IS NULL AND o.outside_process_code IS NULL
  AND ${WHOLE_ITEM_PO.replaceAll("w.wo_no", "o.wo_no")} IS NULL
  AND EXISTS (SELECT 1 FROM works_orders bw
              WHERE bw.wo_no = o.wo_no AND bw.job_sheet_printed_at IS NOT NULL
                AND bw.status IN ('open', 'in_progress'))
  AND NOT EXISTS (SELECT 1 FROM kit_job_components bk WHERE bk.kit_wo_no = o.wo_no)
  AND ${LOADED_QTY} > 0)`;
export const REMAINING_QTY = `${REMAINING}::float8`;

export const OPERATION_COLUMNS = `
  o.id, o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
  o.operation_code AS "operationCode", o.setup_minutes AS "setupMinutes",
  o.run_speed::float8 AS "runSpeed", o.operators, o.planned_qty::float8 AS "plannedQty",
  o.planned_on::text AS "plannedOn", o.sequence_on_day AS "sequenceOnDay",
  o.date_locked AS "dateLocked", o.booked_qty::float8 AS "bookedQty",
  o.scrapped_qty::float8 AS "scrappedQty", ${REMAINING_QTY} AS "remainingQty",
  ${LOADED_QTY} AS "loadedQty", ${BOOKABLE} AS bookable,
  o.setup_hours::float8 AS "setupHours", o.run_hours::float8 AS "runHours",
  o.down_hours::float8 AS "downHours", ${ESTIMATED_HOURS} AS "estimatedHours",
  (SELECT count(*) FROM production_bookings pb WHERE pb.job_operation_id = o.id)::int
    AS "bookingCount",
  o.completed_at AS "completedAt", o.outside_process_code AS "outsideProcessCode",
  ${OUTSIDE_WORK} AS "outsideProcess", ${HAND_WORK} AS "handWork",
  ${JOB_STEP_JSON} AS step`;
/** What the planning board and a machine's jobs show of operation `o` of job `w`. */
export const BOARD_STEP_COLUMNS = `
  o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
  o.operation_code AS "operationCode", o.planned_on::text AS "plannedOn",
  o.sequence_on_day AS "sequenceOnDay", o.planned_qty::float8 AS "plannedQty",
  o.booked_qty::float8 AS "bookedQty", ${REMAINING_QTY} AS "remainingQty",
  ${ESTIMATED_HOURS} AS "estimatedHours", o.run_speed::float8 AS "runSpeed",
  w.job_sheet_printed_at IS NOT NULL AS "jobSheetPrinted"`;

/** Stock movement reference of a job receipt's pallets. */
export const receiptReference = (woNo: number, receiptId: number) =>
  `WO ${woNo} receipt ${receiptId}`;

/** Job `w`'s labour so far at each work centre's labour rate. */
export const LABOUR_COST = `coalesce((
  SELECT sum(${BOOKED_HOURS} * lm.labour_rate)
  FROM production_bookings b
  JOIN job_operations o ON o.id = b.job_operation_id
  JOIN machines lm ON lm.code = o.machine_code
  WHERE o.wo_no = w.wo_no), 0)`;

export const BOOKING_COLUMNS = `
  b.id, b.job_operation_id AS "operationId", o.wo_no AS "woNo", o.seq,
  o.machine_code AS "machineCode", o.operation_code AS "operationCode",
  b.good_qty::float8 AS "goodQty", b.scrap_qty::float8 AS "scrapQty",
  b.setup_hours::float8 AS "setupHours", b.run_hours::float8 AS "runHours",
  b.down_hours::float8 AS "downHours", b.reason_code AS "reasonCode",
  b.downtime_reason_code AS "downtimeReasonCode", b.waste_reason_code AS "wasteReasonCode",
  b.operator_code AS "operatorCode", b.booked_at AS "bookedAt", b.notes,
  ARRAY(SELECT coalesce(nullif(h.description, ''), h.code)
        FROM reference_codes h
        WHERE h.kind = 'operator' AND h.code IN (
          SELECT unnest(ht.helper_codes) FROM production_timers ht WHERE ht.booking_id = b.id OR ht.id = b.timer_id)
        ORDER BY 1, h.code) AS "helperNames",
  b.crew_size AS "crewSize",
  (CASE WHEN b.crew_size IS NOT NULL THEN round(${CREW_HOURS}, 4) END)::float8
    AS "stdLabourHours",
  b.corrects_id AS "correctsId",
  (SELECT cu.name FROM auth_user cu WHERE b.corrects_id IS NOT NULL AND cu.id = b.created_by)
    AS "correctedBy",
  b.idempotency_key AS "idempotencyKey", b.created_at AS "createdAt"`;

export const RECEIPT_COLUMNS = `
  r.id, r.wo_no AS "woNo", r.quantity::float8 AS quantity, r.unit_cost::float8 AS "unitCost",
  r.received_at AS "receivedAt", r.operator_code AS "operatorCode",
  r.crew_size AS "crewSize", r.notes, r.reason,
  ARRAY(SELECT pl.id FROM pallets pl WHERE pl.source_job_receipt_id = r.id ORDER BY pl.id)
    AS "palletIds",
  r.reversal_of AS "reversalOf",
  EXISTS (SELECT 1 FROM job_receipts rr WHERE rr.reversal_of = r.id) AS reversed,
  r.amends_id AS "amendsId",
  (r.quantity + coalesce((SELECT sum(ra.quantity) FROM job_receipts ra
                          WHERE ra.amends_id = r.id), 0))::float8 AS "netQuantity",
  r.idempotency_key AS "idempotencyKey", r.created_at AS "createdAt"`;

export const ISSUE_COLUMNS = `
  i.id, i.wo_no AS "woNo", i.pallet_id AS "palletId", i.part_id AS "partId",
  ip.part_no AS "partNo", i.quantity::float8 AS quantity, i.unit_cost::float8 AS "unitCost",
  i.issued_at AS "issuedAt", i.reversal_of AS "reversalOf",
  (CASE WHEN i.reversal_of IS NULL
        THEN i.quantity + coalesce((SELECT sum(r.quantity) FROM material_issues r
                                    WHERE r.reversal_of = i.id), 0)
        ELSE 0 END)::float8 AS "returnableQty",
  i.damaged_qty::float8 AS "damagedQty", i.short_qty::float8 AS "shortQty", i.notes,
  i.substitute,
  (SELECT pa.po_ref FROM pallets pa WHERE pa.id = i.pallet_id) AS "poRef",
  ip.is_trim AS "trim", ip.kind = 'board' AS "isBoard", ip.unit_code AS "unitCode"`;

/** Select list for `job_leftovers jl JOIN parts lp ON lp.id = jl.part_id`. */
export const LEFTOVER_COLUMNS = `
  jl.id, jl.pallet_id AS "palletId", lp.part_no AS "partNo", jl.quantity::float8 AS quantity,
  jl.unit_cost::float8 AS "unitCost", jl.disposition, jl.created_at AS "createdAt"`;

/** Parts issued to a job that count as its board. */
export const BOARD_KINDS = "('board', 'roll')";

/** The spec `v` names a board: a stock sheet or a grade bought from a supplier. */
export const NAMES_BOARD = `(v.id IS NOT NULL AND NOT v.bought_in
  AND (v.stock_board_part_id IS NOT NULL OR v.supplier_material_id IS NOT NULL))`;

/** Job `w` assembles a kit from its components. */
export const IS_KIT = "EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)";

/**
 * The job's spec `v` names a board, so nothing is booked on job `w` until board is issued. Not
 * a kit job (made from its components) nor a job brought over from OrderlineBOX.
 */
export const NEEDS_BOARD = `(${NAMES_BOARD} AND NOT ${IS_KIT}
   AND w.created_by IS DISTINCT FROM '${IMPORT_USER.id}')`;

/**
 * Job `w` ran (all or partly) on rack trim: uncounted offcuts, marked on the job with the PO
 * on their load tag. It counts as having its board, so it is not waiting for board or short.
 */
export const RACK_TRIM = `EXISTS (SELECT 1 FROM job_rack_trim rt WHERE rt.wo_no = w.wo_no)`;

const boardIssued = (which = "") => `coalesce((
    SELECT sum(i.quantity) FROM material_issues i JOIN parts ip ON ip.id = i.part_id
    WHERE i.wo_no = w.wo_no AND ip.kind IN ${BOARD_KINDS}${which}), 0)::float8`;

/** Board and roll issued to job `w`, net of returns. */
export const BOARD_ISSUED = boardIssued();

/** Job `w`'s latest board decision to cut it from stock sheets (decided or processed). */
const DECIDED_STOCK = (column: string) => `(
    SELECT bdd.${column} FROM board_decisions bdd
    WHERE bdd.wo_no = w.wo_no AND bdd.choice = 'stock' AND bdd.status IN ('decided', 'processed')
    ORDER BY bdd.id DESC LIMIT 1)`;

/**
 * The stock board part a board decision chose for job `w` (decided or processed), else null: it
 * is the job's own board when it is issued, not a substitute.
 */
export const DECIDED_STOCK_PART = DECIDED_STOCK("stock_part_id");

/** The sheets of it decided for job `w`'s first component, else null. */
export const DECIDED_STOCK_SHEETS = DECIDED_STOCK("sheets");

/** Blanks out of one of those sheets, else null. */
export const DECIDED_STOCK_UP = DECIDED_STOCK("number_up");

/** When that decision was made, else null. */
export const DECIDED_STOCK_AT = DECIDED_STOCK("decided_at");

/** The job's own board part: its spec's stock sheet, else the one a board decision chose. */
export const JOB_BOARD_PART = `coalesce(v.stock_board_part_id, ${DECIDED_STOCK_PART})`;

/** Part `ip` is a sheet of the spec's own (outer) board: its stock sheet or its mill grade. */
export const ownBoard = (ip: string) => `coalesce(
  ${ip}.id = v.stock_board_part_id
  OR ${ip}.material_id = (SELECT jsm.material_id FROM supplier_materials jsm
                          WHERE jsm.id = v.supplier_material_id), false)`;

/** Part `ip` is a laminated job's inner-sleeve board (and not also its outer board). */
export const innerBoard = (ip: string) => `coalesce(
  v.inner_sleeve AND NOT ${ownBoard(ip)} AND ${ip}.id IS DISTINCT FROM ${DECIDED_STOCK_PART}
  AND (${ip}.id = v.inner_stock_board_part_id
       OR ${ip}.material_id = (SELECT jsm.material_id FROM supplier_materials jsm
                               WHERE jsm.id = v.inner_supplier_material_id)), false)`;

/**
 * The board part of grade `materialId` job `woNo` has most of (net of returns, trim last): what
 * its leftovers of that grade were cut from. Null when none was issued.
 */
export const LEFTOVERS_FROM = (woNo: string, materialId: string) => `(
  SELECT i.part_id FROM material_issues i JOIN parts ip ON ip.id = i.part_id
  WHERE i.wo_no = ${woNo} AND ip.kind = 'board' AND ip.material_id = ${materialId}
  GROUP BY i.part_id, ip.is_trim HAVING sum(i.quantity) > 0
  ORDER BY ip.is_trim, sum(i.quantity) DESC, i.part_id LIMIT 1)`;

/** `BOARD_ISSUED` less a laminated job's inner sleeves: with only those, its board is not out. */
export const OUTER_BOARD_ISSUED = boardIssued(` AND NOT ${innerBoard("ip")}`);

/**
 * Press sheets on one order sheet of spec version `v` (Trello card 101), across times along. 1
 * for an item cut from stock board, whose sheet is the stock sheet.
 */
export const PRESS_PER_ORDER_SHEET = `(CASE WHEN v.stock_board_part_id IS NULL
    THEN greatest(coalesce(v.order_across, 1), 1) * greatest(coalesce(v.order_along, 1), 1)
    ELSE 1 END)`;

/** Blanks of spec version `v` out of one press sheet. */
const NUMBER_UP = "greatest(coalesce(v.number_out_deckle, 1) * coalesce(v.number_out_chop, 1), 1)";

/** Order sheets of spec version `v` that give `blanks` of it, rounded up, no overs. */
export const orderSheetsFor = (blanks: string) =>
  `ceil((${blanks}) / (${NUMBER_UP} * ${PRESS_PER_ORDER_SHEET}))`;

/** Sheets job `w` needs that are not cut from its main blank: second component, inner sleeve. */
const OTHER_SHEETS = `(${SECOND_COMPONENT_SHEETS} + ${INNER_SLEEVE_SHEETS})`;

/**
 * Order sheets of its own board job `w` (spec version `v`) still needs when the stock sheets a
 * board decision chose for it make too few. 0 when none were chosen, when how many blanks they
 * give is not known, for a partition with no pieces on file, and when they leave no more than
 * the receipt tolerance short, as board counts everywhere. Those sheets stay on Board to order,
 * print on the job sheet and count in the job's board.
 */
export const DECIDED_REST_SHEETS = `(CASE
    WHEN v.stock_board_part_id IS NULL AND v.supplier_material_id IS NOT NULL
      AND NOT ${PARTITION_WITHOUT_PIECES}
      AND ${DECIDED_STOCK_SHEETS} * ${DECIDED_STOCK_UP}
          < w.quantity * ${PIECES_PER_BOX} * ${(100 - RECEIPT_TOLERANCE_PCT) / 100}
    THEN ${orderSheetsFor(`w.quantity * ${PIECES_PER_BOX} - ${DECIDED_STOCK_SHEETS} * ${DECIDED_STOCK_UP}`)}
    ELSE 0 END)`;

/**
 * Sheets of board job `w` (spec version `v`, part `p`) needs, as the job sheet works them out,
 * with no overs (RL orders no extra board). A job a board decision put on stock sheets needs the
 * sheets decided and its own board for whatever they leave short. Null when the job needs no
 * board, or is for a partition with no pieces on file: its sheets are then what a board decision
 * says.
 */
export const BOARD_REQUIRED = `(CASE WHEN ${NEEDS_BOARD} THEN
    coalesce(${DECIDED_STOCK_SHEETS} + ${DECIDED_REST_SHEETS},
      CASE WHEN NOT ${PARTITION_WITHOUT_PIECES}
           THEN ${orderSheetsFor(`w.quantity * ${PIECES_PER_BOX}`)} END)
    + ${OTHER_SHEETS}
  END)::int`;

/**
 * Job `w` (spec version `v`) is cut from stock sheets: its spec names one, or its latest board
 * decision chose them. Board bought for a job is not stock board.
 */
export const STOCK_BOARD_JOB = `(v.stock_board_part_id IS NOT NULL OR coalesce((
    SELECT sbd.choice = 'stock' FROM board_decisions sbd
    WHERE sbd.wo_no = w.wo_no AND sbd.status IN ('decided', 'processed')
    ORDER BY sbd.id DESC LIMIT 1), false))`;

/**
 * The standard overage, percent, for job `w`'s stock board (Setup > Company); null when it needs
 * none (docs/departures.md, "Stock board is issued with an overage").
 */
export const STOCK_BOARD_OVERAGE_PCT = `(CASE WHEN ${NEEDS_BOARD} AND ${STOCK_BOARD_JOB}
    THEN (SELECT cs.stock_board_overage_pct FROM company_settings cs WHERE cs.id) END)`;

/** The overage percent for job `w`'s board now: what whoever last issued it chose, else that. */
export const BOARD_OVERAGE_PCT = `(CASE WHEN ${STOCK_BOARD_OVERAGE_PCT} IS NULL THEN 0
    ELSE coalesce(w.board_overage_pct, ${STOCK_BOARD_OVERAGE_PCT}) END)`;

/**
 * Sheets to issue to job `w` in all: the overage goes on what comes from stock, not on its own
 * board ordered for the rest (domain `boardToIssue`). Null when it needs no board.
 */
export const BOARD_TARGET = `(ceil((${BOARD_REQUIRED} - ${DECIDED_REST_SHEETS})
    * (100 + ${BOARD_OVERAGE_PCT}) / 100) + ${DECIDED_REST_SHEETS})::int`;

/** Good quantity booked on job `w`'s last operation: what it has made (0 with no route). */
export const MADE_QTY = `coalesce((
    SELECT mo.booked_qty FROM job_operations mo WHERE mo.wo_no = w.wo_no
    ORDER BY mo.seq DESC LIMIT 1), 0)::float8`;

/** A kit component's job `w`: the sales order its kit is for. Null for any other job. */
const KIT_ORDER_NO = `
  CASE WHEN w.kit_wo_no IS NOT NULL THEN job_order_no(NULL, w.kit_wo_no) END`;

/** The sales order job `w` is made for (with `WORKS_ORDER_JOINS`); null for a stock job. */
export const JOB_ORDER_NO = `coalesce(l.order_no, ${KIT_ORDER_NO})`;

/** The sample job `w` makes, as JSON (domain `JobSample`); null for every other job. */
export const JOB_SAMPLE_JSON = `(
  SELECT json_build_object('id', jsa.id, 'sampleNo', jsa.sample_no)
  FROM spec_samples jsa WHERE jsa.id = w.spec_sample_id)`;

/** Why job `w` is on hold, as JSON (domain `JobHold`); null when it is not, or is finished. */
export const JOB_HOLD_JSON = `(CASE WHEN w.held_at IS NOT NULL AND w.status IN ('open', 'in_progress')
  THEN json_build_object('reason', w.hold_reason,
    'heldBy', (SELECT hu.name FROM auth_user hu WHERE hu.id = w.held_by),
    'heldOn', (w.held_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text) END)`;

/** Who marked job `w`'s CAD ready and when, as JSON (domain `JobCadReady`); null when nobody did. */
export const JOB_CAD_READY_JSON = `(CASE WHEN w.cad_ready_at IS NOT NULL
  THEN json_build_object(
    'readyBy', (SELECT cu.name FROM auth_user cu WHERE cu.id = w.cad_ready_by),
    'readyOn', (w.cad_ready_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text) END)`;

/**
 * Job `w` is rush: marked itself, or its order line is. A kit's component is when its kit is.
 *
 * A value read from the one job, not `EXISTS (…)`: the planner answers an EXISTS in a list by
 * reading every job ever made once, with its order line, before the first row.
 */
export const JOB_RUSH = `coalesce((
  SELECT rw.rush OR coalesce(rl.rush, false)
  FROM works_orders rw LEFT JOIN sales_order_lines rl
    ON rl.id = job_line_id(rw.sales_order_line_id, rw.split_from_wo_no)
  WHERE rw.wo_no = coalesce(w.kit_wo_no, w.wo_no)), false)`;

/**
 * Job `w` makes goods again: raised from a return, or a complaint links it, the job it was split
 * off or its order as the redo. The rule of `REDO_JOBS`, for one job of a list that has
 * `WORKS_ORDER_JOINS`.
 */
export const JOB_REDO = `(w.customer_return_line_id IS NOT NULL OR coalesce((
  SELECT true FROM complaint_links rk
  WHERE rk.wo_no IN (w.wo_no, w.split_from_wo_no) OR rk.order_no = l.order_no
  LIMIT 1), false))`;

/** The notes of the sample job `w` makes, as they are now. */
export const JOB_SAMPLE_NOTES = `coalesce((
  SELECT jsa.notes FROM spec_samples jsa WHERE jsa.id = w.spec_sample_id), '')`;

/** What order line `l` still has to despatch, its unshipped call-offs included. */
export const LINE_OUTSTANDING = `
  (CASE WHEN l.status = 'open' THEN greatest(l.quantity - l.despatched_qty, 0) ELSE 0 END)`;

/**
 * Whether the order line job `w` is for has shipped in full: its own line, or for a job split
 * off another or a kit component's, that job's line.
 */
export const ORDER_SHIPPED = `
  EXISTS (SELECT 1 FROM sales_order_lines l
          WHERE l.id = coalesce(w.sales_order_line_id,
                                (SELECT parent.sales_order_line_id FROM works_orders parent
                                 WHERE parent.wo_no = coalesce(w.kit_wo_no, w.split_from_wo_no)))
            AND l.status <> 'cancelled' AND ${LINE_OUTSTANDING} <= 0)`;

/**
 * The day job `w` was raised, or its order `so` was taken when that is earlier: a job brought
 * over from OrderlineBOX was entered here long after it was raised there.
 */
export const JOB_RAISED_ON = `least((w.created_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date,
  so.order_date)::text`;

/**
 * The job the stock job `w` makes is held for: an order line's (a split job's is held under the
 * line's first job), or its own while the kit it is for is open. Null: free stock.
 */
export const STOCK_HELD_FOR = `(CASE
  WHEN job_line_id(w.sales_order_line_id, w.split_from_wo_no) IS NOT NULL
  THEN coalesce(w.split_from_wo_no, w.wo_no)
  WHEN EXISTS (SELECT 1 FROM works_orders kw
               WHERE kw.wo_no = w.kit_wo_no AND kw.status IN ('open', 'in_progress'))
  THEN w.wo_no END)`;

/** Finished goods of job `w` in stock, net of reversals. */
export const BOOKED_TO_STOCK = `coalesce((
  SELECT sum(r.quantity) FROM job_receipts r WHERE r.wo_no = w.wo_no), 0)`;

/** Production, board or finished stock was booked on job `<job>`. */
export const hasWork = (job: string) => `(
  EXISTS (SELECT 1 FROM production_bookings b JOIN job_operations o ON o.id = b.job_operation_id
          WHERE o.wo_no = ${job}.wo_no)
  OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = ${job}.wo_no)
  OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = ${job}.wo_no))`;

/** The first day a step of job `w` still to do is planned on. */
export const PLANNED_ON = `(SELECT min(o.planned_on)::text FROM job_operations o
  WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL)`;

/** The line's customer PO, or the order's; empty with neither (with `WORKS_ORDER_JOINS`). */
export const CUSTOMER_PO = "coalesce(nullif(l.customer_po, ''), so.customer_po, '')";

export const DESCRIPTION =
  "coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')";

/** Select list for `works_orders w` with `WORKS_ORDER_JOINS`. */
export const WORKS_ORDER_COLUMNS = `
  w.wo_no AS "woNo", l.id AS "salesOrderLineId", l.order_no AS "orderNo",
  l.line_no AS "lineNo", ${CUSTOMER_PO} AS "customerPo",
  coalesce(v.customer_ref, '') AS "customerRef",
  c.code AS "customerCode", c.name AS "customerName",
  w.part_id AS "partId", p.part_no AS "partNo", s.item_no AS "specNo",
  v.version_no AS "versionNo",
  ${DESCRIPTION} AS description,
  w.quantity::float8 AS quantity, w.due_on::text AS "dueOn", w.status,
  (w.status IN ('open', 'in_progress') AND l.id IS NOT NULL AND l.status <> 'cancelled'
   AND ${LINE_OUTSTANDING} <= 0) AS "shippedInFull",
  coalesce(l.status = 'complete' AND l.despatched_qty < l.quantity, false) AS "orderClosedShort",
  w.job_sheet_printed_at AS "jobSheetPrintedAt", w.completed_at AS "completedAt",
  ${NEXT_PLACE} AS "nextMachineCode",
  ${PLANNED_ON} AS "plannedOn",
  ${BOOKED_TO_STOCK}::float8 AS "bookedToStockQty",
  ${MADE_QTY} AS "madeQty",
  coalesce((SELECT sum(i.quantity) FROM material_issues i WHERE i.wo_no = w.wo_no
            AND NOT EXISTS (SELECT 1 FROM ink_parts ik WHERE ik.part_id = i.part_id)), 0)::float8
    AS "issuedQty",
  w.kit_wo_no AS "kitWoNo", ${JOB_SAMPLE_JSON} AS sample,
  ${JOB_HOLD_JSON} AS hold, ${JOB_CAD_READY_JSON} AS "cadReady", ${JOB_RUSH} AS rush,
  ${KIT_ORDER_NO} AS "kitOrderNo", w.created_at AS "createdAt",
  ${JOB_RAISED_ON} AS "raisedOn", w.job_notes AS "jobNotes",
  w.special_requirements AS "specialRequirements", item_flag_ids(s.id) AS "flagIds"`;

/**
 * Joins from `works_orders w` to its part and the design `v` it is made to: the item's as it is
 * now, or the one a started job kept when its item was changed under it (docs/departures.md, "An
 * item is edited in place").
 */
export const DESIGN_JOINS = `JOIN parts p ON p.id = w.part_id
  LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true`;

/** `DESIGN_JOINS`, and those to its spec, order line and customer. */
export const WORKS_ORDER_JOINS = `
  ${DESIGN_JOINS}
  LEFT JOIN specs s ON s.id = v.spec_id
  LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders so ON so.order_no = l.order_no
  LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)`;

export const WORKS_ORDER_FROM = `works_orders w ${WORKS_ORDER_JOINS}`;

/** The press sheet of spec version `v` on `side`, the way its `blank` runs. */
const pressSheet = (side: "deckle" | "chop", blank: "width" | "length") => `(
  CASE WHEN v.sheet_deckle_16ths > 0 AND v.sheet_chop_16ths > 0 THEN v.sheet_${side}_16ths
       ELSE coalesce((SELECT sbp.${side}_16ths FROM parts sbp WHERE sbp.id = v.stock_board_part_id),
                     CASE WHEN v.blank_${blank}_16ths > 0
                          THEN v.blank_${blank}_16ths * v.number_out_${side} + v.trim_${side}_16ths END)
  END)`;

/**
 * The board sheet of a job's spec version `v`, sixteenths: the sheet ordered for it, else its
 * stock sheet, else the blank times the number out plus trim (as the job sheet works it out).
 * Null when unknown.
 */
export const SHEET_WIDTH = pressSheet("deckle", "width");
export const SHEET_LENGTH = pressSheet("chop", "length");

const orderSheet = (press: string, count: "across" | "along", blank: "width" | "length") =>
  `(CASE WHEN v.stock_board_part_id IS NULL
    THEN ${press} * greatest(coalesce(v.order_${count}, 1), 1)
         + coalesce(v.order_trim_${blank}_16ths, 0)
    ELSE ${press} END)`;

/**
 * The order sheet of spec version `v`, sixteenths (Trello card 101): the press sheet times the
 * press sheets across and along it, plus its extra trim; the stock sheet for an item cut from
 * stock board. What the board is bought, received and corrugated as.
 */
export const ORDER_SHEET_WIDTH = orderSheet(SHEET_WIDTH, "across", "width");
export const ORDER_SHEET_LENGTH = orderSheet(SHEET_LENGTH, "along", "length");

/**
 * The spec `v` has a second component cut from a sheet of another size: each component's board
 * is counted apart. With one sheet size for both, their board is one pile.
 */
export const TWO_SHEETS = `(${HAS_SECOND_COMPONENT}
  AND (${SECOND_SHEET_DECKLE}, ${SECOND_SHEET_CHOP})
      IS DISTINCT FROM (${ORDER_SHEET_WIDTH}, ${ORDER_SHEET_LENGTH}))`;

/** Board part `alias` is the second component's sheet. */
export const isSecondSheet = (alias: string) =>
  `(${alias}.deckle_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_DECKLE}
    AND ${alias}.chop_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_CHOP})`;

export const SHEET_COLUMNS = `
  ${SHEET_WIDTH} AS "sheetWidth16ths",
  ${SHEET_LENGTH} AS "sheetLength16ths"`;

/** What a board decision for job `w` says in `column`, else the item's own. */
const decidedOr = (column: string, own: string) =>
  `CASE WHEN ${DECIDED_STOCK_PART} IS NULL THEN ${own} ELSE ${DECIDED_STOCK(column)} END`;

/** Domain `JobBoardLayout` of job `w`: its main blank and what `BOARD_REQUIRED` counts. */
export const BOARD_LAYOUT_JSON = `(CASE WHEN ${NEEDS_BOARD} THEN json_build_object(
    'blankWidth16ths', nullif(v.blank_width_16ths, 0),
    'blankLength16ths', nullif(v.blank_length_16ths, 0),
    'rotate', coalesce(v.die_cut, false),
    'partition', v.partition_pieces,
    'blanks', (w.quantity * ${PIECES_PER_BOX})::float8,
    'sheetWidth16ths', ${decidedOr("sheet_deckle_16ths", ORDER_SHEET_WIDTH)},
    'sheetLength16ths', ${decidedOr("sheet_chop_16ths", ORDER_SHEET_LENGTH)},
    'numberUp', ${decidedOr("number_up", `${NUMBER_UP} * ${PRESS_PER_ORDER_SHEET}`)},
    'otherSheets', (${OTHER_SHEETS} + ${DECIDED_REST_SHEETS})::int) END)`;

/** Whether an open job's customer is on stop, with `WORKS_ORDER_JOINS`: ask before making it. */
export const CUSTOMER_ON_STOP = `
  (w.status IN ('open', 'in_progress') AND coalesce(c.credit_status = 'on_stop', false))`;

/** The job, order and part columns of a step's job `w`, with `WORKS_ORDER_JOINS`. */
export const JOB_COLUMNS = `
  w.status AS "jobStatus", w.due_on::text AS "jobDueOn",
  l.order_no AS "orderNo", l.line_no AS "lineNo", ${CUSTOMER_PO} AS "customerPo",
  c.code AS "customerCode", c.name AS "customerName", p.part_no AS "partNo",
  ${DESCRIPTION} AS description, ${JOB_STEP_JSON} AS step, ${JOB_SAMPLE_JSON} AS sample,
  ${JOB_HOLD_JSON} AS hold, ${JOB_CAD_READY_JSON} AS "cadReady", ${JOB_RUSH} AS rush`;

/** `JOB_COLUMNS` and the rest the planning board shows, with `PREVIOUS_OPERATION_JOIN`. */
export const BOARD_JOB_COLUMNS = `${JOB_COLUMNS},
  prev.machine_code AS "previousMachineCode", prev.planned_on::text AS "previousPlannedOn",
  ${JOB_REDO} AS redo, ${ORDER_SHIPPED} AS "orderShipped", ${SHEET_COLUMNS},
  item_flag_ids(s.id) AS "flagIds"`;

export const PALLET_COLUMNS = `
  pl.id AS "palletId", pp.part_no AS "partNo",
  coalesce((SELECT r.quantity_delta FROM stock_movements r
            WHERE r.pallet_id = pl.id AND r.type = 'production_receipt'
            ORDER BY r.id LIMIT 1), 0)::float8
    AS "producedQty",
  pl.quantity::float8 AS quantity, ${HAS_SHIPPED("pl")} AS shipped,
  pl.location_code AS "locationCode",
  pl.pallet_type_code AS "palletTypeCode", pl.created_at AS "createdAt"`;

/** The one row a query by its key answers. */
export const only = <A>(rows: ReadonlyArray<A>) => rows[0]!;

export const readIds = rowsOf({ id: Schema.Int });
export const readOperations = rowsAs(JobOperation);
export const readBookings = rowsAs(ProductionBooking);
export const readIssues = rowsAs(MaterialIssue);
export const readReceipts = rowsAs(JobReceipt);
export const readSummaries = rowsAs(WorksOrderSummary);
