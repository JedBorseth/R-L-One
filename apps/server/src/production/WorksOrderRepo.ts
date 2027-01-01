import {
  type AddJobOperationInput,
  AlreadyExists,
  type ApplyPlanMovesInput,
  type ArrearsMoved,
  type BoardOnOrder,
  BUSINESS_TIME_ZONE,
  businessDate,
  type CancelLineBoardPo,
  type CompleteOperationInput,
  type CompleteWorksOrderInput,
  type CreateStockWorksOrderInput,
  type CurrentUser,
  dateText,
  type Forbidden,
  type HoldWorksOrderInput,
  InvalidState,
  type IsoDate,
  JobLeftover,
  JobOperation,
  JobReceipt,
  JobRouteChanged,
  type ListWorksOrdersInput,
  MachineJob,
  type MachineJobsInput,
  MachineSchedule,
  type MachineScheduleInput,
  MaterialIssue,
  type MoveOperationInput,
  NotFound,
  type PlanArrearsInput,
  PlanHoursDay,
  type PlanHoursInput,
  type PlanMove,
  type PlanMoved,
  type PlannedAt,
  type PlanOperationInput,
  PlanShift,
  PlanUndoStep,
  PlanWhatIf,
  type PlanWhatIfInput,
  type PreviewPlanMovesInput,
  ProductionBooking,
  type ReorderJobOperationsInput,
  type ReplanWorksOrderInput,
  type RescheduleArrearsInput,
  ScheduledOperation,
  type SetJobCadReadyInput,
  type SetJobStepsInput,
  type SheetSize,
  type SpecRouteOpInput,
  SpecRoutePiece,
  standardCrew,
  type UndoPlanMovesInput,
  type UnknownReference,
  UnplannedOperation,
  type UpdateJobOperationInput,
  type UpdateWorksOrderInput,
  ValidationFailed,
  WorksOrder,
  WorksOrderCounts,
  WorksOrderPallet,
  type WorksOrderSummary,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsSized, customerMatches } from "../customers/sqlHelpers.ts";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import { DATE_MOVE_JSON, MOVABLE_LINE } from "../sales/dateMoves.ts";
import { JOB_NEEDED_BY } from "../sales/deliveries.ts";
import { actorId } from "../shared/Actor.ts";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { References } from "../shared/References.ts";
import { Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { SAMPLE_ONLY_PART } from "../shared/sampleParts.ts";
import {
  addDays,
  type CalendarView,
  daysBetween,
  ProductionCalendar,
  plannableDay,
} from "./Calendar.ts";
import { JobFactory } from "./JobFactory.ts";
import { settleJobBoard } from "./jobBoard.ts";
import { JOB_BOARD_COSTING_JSON } from "./jobBoardCosting.ts";
import { JOB_BOARD_JSON, ROUTE_TEXT } from "./jobBoardSql.ts";
import {
  dueMove,
  noteJobChange,
  plannedAfterDue,
  quantityMove,
  REPRINT,
  voidJobSheet,
  voidSheetFor,
} from "./jobChanges.ts";
import { completeJob, reopenJob } from "./jobCompletion.ts";
import { JOB_MARGIN_JSON, LANDED_COST, MATERIAL_COST } from "./jobProfitSql.ts";
import { liveSplits } from "./jobSplitSql.ts";
import { freeHeldComponents } from "./kitLeftovers.ts";
import { LATE_FINISH_JSON } from "./lateSteps.ts";
import { freeOvers } from "./madeStock.ts";
import { operationFlags, outsideProcessOf } from "./operationFlags.ts";
import { outsideMachine } from "./outsideMachine.ts";
import { dueBack, IN_HOUSE, OUTWORK_COST, OUTWORK_PO_NOS, WHOLE_ITEM_PO } from "./outworkSql.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";
import { type NewMachine, type PlanStep, planBoard, pushedLater } from "./planMoves.ts";
import { REDO_JOBS } from "./redoSql.ts";
import { type ReorderStep, reorderedPlan, reorderedSeqs } from "./reorder.ts";
import {
  BOARD_ISSUED,
  BOARD_JOB_COLUMNS,
  BOARD_KINDS,
  BOARD_LAYOUT_JSON,
  BOARD_OVERAGE_PCT,
  BOARD_REQUIRED,
  BOARD_TARGET,
  BOOKABLE,
  BOOKED_HOURS,
  BOOKING_COLUMNS,
  CUSTOMER_ON_STOP,
  DECIDED_REST_SHEETS,
  decodeOperations,
  decodeSummaries,
  ESTIMATED_HOURS,
  ISSUE_COLUMNS,
  JOB_BOARD_PART,
  JOB_CAD_READY_JSON,
  JOB_HOLD_JSON,
  JOB_ORDER_NO,
  JOB_RAISED_ON,
  JOB_RUSH,
  JOB_SAMPLE_JSON,
  JOB_SAMPLE_NOTES,
  LABOUR_COST,
  LEFTOVER_COLUMNS,
  LINE_OUTSTANDING,
  LOADED_QTY,
  MADE_QTY,
  NEEDS_BOARD,
  OPERATION_COLUMNS,
  PALLET_COLUMNS,
  RECEIPT_COLUMNS,
  REMAINING_QTY,
  SHEET_COLUMNS,
  STOCK_BOARD_OVERAGE_PCT,
  WHOLE_HOURS,
  WORKS_ORDER_COLUMNS,
  WORKS_ORDER_FROM,
  WORKS_ORDER_JOINS,
} from "./rows.ts";
import { RUNNING_TIMERS, requireNoTimer, TIMER_OPERATOR, timerIsRunning } from "./runningTimers.ts";
import { ON_PLAN, shippedOut } from "./shippedOut.ts";
import { JOB_STEP_JSON, NEXT_PLACE, PREVIOUS_OPERATION_JOIN } from "./stepSql.ts";
import { setStockCost } from "./stockJobCost.ts";

const decodeWorksOrder = Schema.decodeUnknownEffect(WorksOrder);
const decodeJsonOperations = decodeJsonRows(JobOperation);
const decodeJsonBookings = decodeJsonRows(ProductionBooking);
const decodeJsonIssues = decodeJsonRows(MaterialIssue);
const decodeJsonReceipts = decodeJsonRows(JobReceipt);
const decodeJsonPallets = decodeJsonRows(WorksOrderPallet);
const decodeJsonLeftovers = decodeJsonRows(JobLeftover);

/**
 * Finished stock of job `w`'s part still on its pallets: allocated to it (an order's or a
 * kit's job; what a close-out clears), or for a stock job, whose stock is free stock, the
 * pallets its receipts made and those split off them.
 */
const ON_HAND_WHERE = `pl.part_id = w.part_id AND pl.quantity > 0
  AND (pl.works_order_no = w.wo_no
       OR (pl.works_order_no IS NULL AND w.kit_wo_no IS NULL
           AND job_line_id(w.sales_order_line_id, w.split_from_wo_no) IS NULL
           AND EXISTS (SELECT 1 FROM pallets src
                       JOIN job_receipts r ON r.id = src.source_job_receipt_id
                       WHERE src.id = coalesce(pl.split_from, pl.id) AND r.wo_no = w.wo_no)))`;

/**
 * Pallets of board or roll still held for job `w` (bought or received for it, or returned to
 * its pallet): what completing it by hand frees.
 */
const HELD_BOARD = `(SELECT pl.* FROM pallets pl JOIN parts bp ON bp.id = pl.part_id
  WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0 AND bp.kind IN ${BOARD_KINDS})`;

/** Finished stock on job `w`'s pallets. */
const ON_HAND_QTY = `
  coalesce((SELECT sum(pl.quantity) FROM pallets pl WHERE ${ON_HAND_WHERE}), 0)`;

/**
 * Nothing was booked on job `w`: no production or time, no outwork back, no finished stock
 * booked or held for it. Not said of a job brought over from OrderlineBOX, whose work was
 * done there.
 */
const NOTHING_BOOKED = `(w.created_by IS DISTINCT FROM '${IMPORT_USER.id}'
  AND NOT EXISTS (SELECT 1 FROM job_operations o
                  WHERE o.wo_no = w.wo_no
                    AND (o.booked_qty <> 0 OR o.scrapped_qty <> 0
                         OR o.setup_hours + o.run_hours + o.down_hours <> 0))
  AND NOT EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
  AND ${ON_HAND_QTY} <= 0)`;

/** A job's lists as JSON columns, for `works_orders w`. */
/**
 * What order line `l` takes now, for an open job `w` still making what it took before somebody
 * changed it. Null where that says nothing: the job was given another quantity on purpose, or
 * shares its line or its board with other jobs (split, merged).
 */
const ORDER_LINE_QTY_NOW = `(CASE WHEN w.sales_order_line_id = l.id AND l.status = 'open'
  AND w.status IN ('open', 'in_progress') AND l.quantity <> w.quantity
  AND NOT EXISTS (SELECT 1 FROM works_orders x
                  WHERE x.split_from_wo_no = w.wo_no OR x.merged_into_wo_no = w.wo_no)
  AND EXISTS (SELECT 1 FROM sales_order_line_amendments a
              WHERE a.sales_order_line_id = l.id AND a.old_quantity = w.quantity
                AND a.new_quantity <> a.old_quantity AND a.amended_at >= w.created_at)
  THEN l.quantity::float8 END)`;

const DETAIL_LISTS = `
  ${jsonRows(`SELECT ${OPERATION_COLUMNS} FROM job_operations o WHERE o.wo_no = w.wo_no`, "x.seq")}
    AS operations,
  ${jsonRows(
    `SELECT ${BOOKING_COLUMNS}
     FROM production_bookings b JOIN job_operations o ON o.id = b.job_operation_id
     WHERE o.wo_no = w.wo_no`,
    `x."bookedAt", x.id`,
  )} AS bookings,
  ${jsonRows(
    `SELECT ${ISSUE_COLUMNS}
     FROM material_issues i JOIN parts ip ON ip.id = i.part_id
     WHERE i.wo_no = w.wo_no`,
    `x."issuedAt", x.id`,
  )} AS "materialIssues",
  ${jsonRows(
    `SELECT ${RECEIPT_COLUMNS} FROM job_receipts r WHERE r.wo_no = w.wo_no`,
    `x."receivedAt", x.id`,
  )} AS receipts,
  ${jsonRows(
    `SELECT ${PALLET_COLUMNS}
     FROM pallets pl JOIN parts pp ON pp.id = pl.part_id
     JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
     JOIN job_receipts r ON r.id = src.source_job_receipt_id
     WHERE r.wo_no = w.wo_no`,
    `x."palletId"`,
  )} AS pallets,
  ${jsonRows(
    `SELECT ${LEFTOVER_COLUMNS}
     FROM job_leftovers jl JOIN parts lp ON lp.id = jl.part_id
     WHERE jl.wo_no = w.wo_no`,
    `x.id`,
  )} AS leftovers,
  ${JOB_SAMPLE_NOTES} AS "sampleNotes",
  ${jsonRows(
    `SELECT pl.source_grn_line_id AS "grnLineId", gl.grn_no AS "grnNo", ol.po_no AS "poNo",
            ap.part_no AS "partNo", sum(pl.quantity)::float8 AS sheets,
            min(pl.not_as_ordered) AS note
     FROM pallets pl JOIN parts ap ON ap.id = pl.part_id
     JOIN goods_receipt_lines gl ON gl.id = pl.source_grn_line_id
     JOIN purchase_order_lines ol ON ol.id = gl.po_line_id
     WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0 AND pl.not_as_ordered IS NOT NULL
     GROUP BY pl.source_grn_line_id, gl.grn_no, ol.po_no, ap.part_no`,
    `x."grnLineId"`,
  )} AS "setAsideBoard",
  ${LATE_FINISH_JSON} AS "lateFinish",
  ${NEEDS_BOARD} AS "needsBoard",
  ${JOB_BOARD_PART} AS "boardPartId",
  coalesce(v.pallet_qty, 0) AS "palletQty", v.pallet_type_code AS "palletTypeCode",
  ${BOARD_ISSUED}
    AS "boardIssuedQty",
  w.board_issue_completed_at AS "boardIssueCompletedAt",
  ${BOARD_REQUIRED} AS "boardRequiredQty",
  (CASE WHEN ${NEEDS_BOARD} THEN ${DECIDED_REST_SHEETS} ELSE 0 END)::int AS "boardRestQty",
  ${STOCK_BOARD_OVERAGE_PCT}::float8 AS "stockBoardOveragePct",
  ${BOARD_OVERAGE_PCT}::float8 AS "boardOveragePct",
  ${BOARD_TARGET} AS "boardTargetQty",
  ${BOARD_LAYOUT_JSON} AS "boardLayout",
  ${ON_HAND_QTY}::float8 AS "onHandQty",
  l.status AS "orderLineStatus",
  ${LINE_OUTSTANDING}::float8 AS "orderLineOutstandingQty",
  (CASE WHEN l.id IS NULL THEN 0
        ELSE greatest(${ON_HAND_QTY} - ${LINE_OUTSTANDING}, 0) END)::float8 AS "leftoverQty",
  w.completion_reason AS "completionReason",
  ${NOTHING_BOOKED} AS "nothingBooked",
  coalesce((SELECT sum(pl.quantity) FROM ${HELD_BOARD} pl), 0)::float8 AS "heldBoardQty",
  coalesce((
    SELECT json_agg(json_build_object('despatchNo', jd.despatch_no,
                                      'despatchDate', jd.despatch_date::text,
                                      'quantity', jd.quantity)
                    ORDER BY jd.despatch_date, jd.despatch_no)
    FROM (SELECT dn.despatch_no, dn.despatch_date, sum(jdl.quantity)::float8 AS quantity
          FROM despatch_lines jdl JOIN despatch_notes dn ON dn.despatch_no = jdl.despatch_no
          WHERE jdl.sales_order_line_id = l.id AND dn.status <> 'cancelled'
          GROUP BY dn.despatch_no, dn.despatch_date) jd), '[]'::json) AS despatches,
  json_build_object(
    'material', round(${MATERIAL_COST}, 2)::float8,
    'labour', round(${LABOUR_COST}, 2)::float8,
    'outwork', round(${OUTWORK_COST}, 2)::float8,
    'landed', round(${LANDED_COST}, 2)::float8,
    'board', ${JOB_BOARD_COSTING_JSON}) AS costs,
  ${JOB_MARGIN_JSON} AS margin`;
const decodeSchedule = Schema.decodeUnknownEffect(MachineSchedule);
const decodePlanHours = Schema.decodeUnknownEffect(Schema.Array(PlanHoursDay));
const decodeUndoRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, ...PlanUndoStep.fields.before.fields })),
);
const decodeScheduled = Schema.decodeUnknownEffect(Schema.Array(ScheduledOperation));

/** Thrown out of a what-if's transaction to roll it back, carrying what it worked out. */
class WhatIfDone {
  readonly _tag = "WhatIfDone";
  readonly result: PlanWhatIf;
  constructor(result: PlanWhatIf) {
    this.result = result;
  }
}
const decodeMachineJobs = Schema.decodeUnknownEffect(Schema.Array(MachineJob));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeUnplanned = Schema.decodeUnknownEffect(Schema.Array(UnplannedOperation));

const JobRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  dueOn: Schema.String,
  partId: Schema.Int,
  salesOrderLineId: Schema.NullOr(Schema.Int),
});
const decodeJobRows = Schema.decodeUnknownEffect(Schema.Array(JobRow));

const OperationLockRow = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
  plannedQty: Schema.Number,
  plannedOn: Schema.NullOr(Schema.String),
  outsideProcessCode: Schema.NullOr(Schema.String),
  complete: Schema.Boolean,
  jobStatus: Schema.String,
  bookingCount: Schema.Int,
  last: Schema.Boolean,
  outside: Schema.Boolean,
  /** Purchase orders for the step that are open or have had work received. */
  outworkPoNos: Schema.Array(Schema.Int),
  /** The job assembles a kit from its components. */
  isKit: Schema.Boolean,
});
const decodeOperationLocks = Schema.decodeUnknownEffect(Schema.Array(OperationLockRow));

const MachineRow = Schema.Struct({
  code: Schema.String,
  active: Schema.Boolean,
  /** The planning resource the machine is planned on: its own code when it has none. */
  resourceCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
  extraOperators: Schema.Int,
  extraOperatorsWidth16ths: Schema.NullOr(Schema.Int),
  extraOperatorsLength16ths: Schema.NullOr(Schema.Int),
});
type MachineRow = typeof MachineRow.Type;
const MACHINE_COLUMNS = `
  m.code, m.active, coalesce(m.planning_resource_code, m.code) AS "resourceCode",
  m.operation_code AS "operationCode", m.setup_minutes AS "setupMinutes",
  m.run_speed::float8 AS "runSpeed", m.operators,
  m.extra_operators AS "extraOperators",
  m.extra_operators_width_16ths AS "extraOperatorsWidth16ths",
  m.extra_operators_length_16ths AS "extraOperatorsLength16ths"`;
const decodeMachines = Schema.decodeUnknownEffect(Schema.Array(MachineRow));

/**
 * The standards an operation takes from the machine it moves to; the crew takes the
 * machine's extra operators when the job's sheet calls for them.
 */
const standardsOf = (machine: MachineRow, sheet: SheetSize | null) => ({
  machine_code: machine.code,
  operation_code: machine.operationCode,
  setup_minutes: machine.setupMinutes,
  run_speed: machine.runSpeed,
  operators: standardCrew(machine, sheet),
});

const SheetRow = Schema.Struct({
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
});
const decodeSheets = Schema.decodeUnknownEffect(Schema.Array(SheetRow));
const sheetSize = (row: typeof SheetRow.Type | undefined): SheetSize | null =>
  row && row.sheetWidth16ths !== null && row.sheetLength16ths !== null
    ? { width16ths: row.sheetWidth16ths, length16ths: row.sheetLength16ths }
    : null;

/**
 * What the machines' limits read of a job (`JobFit`) beyond its sheet: a box's panels and
 * the number up, for spec version `v`.
 */
const FIT_COLUMNS = `
  CASE WHEN v.length_16ths > 0 AND v.width_16ths > 0 AND v.depth_16ths > 0 AND NOT v.bought_in
            AND NOT coalesce((SELECT st.two_dimensional FROM styles st WHERE st.id = v.style_id), false)
       THEN v.length_16ths END AS "panelLength16ths",
  CASE WHEN v.length_16ths > 0 AND v.width_16ths > 0 AND v.depth_16ths > 0 AND NOT v.bought_in
            AND NOT coalesce((SELECT st.two_dimensional FROM styles st WHERE st.id = v.style_id), false)
       THEN v.width_16ths END AS "panelWidth16ths",
  greatest(coalesce(v.number_out_deckle * v.number_out_chop, 1), 1) AS "numberUp",
  CASE WHEN v.blank_width_16ths > 0 AND v.blank_length_16ths > 0
       THEN v.blank_width_16ths * v.number_out_deckle END AS "blanksWidth16ths",
  CASE WHEN v.blank_width_16ths > 0 AND v.blank_length_16ths > 0
       THEN v.blank_length_16ths * v.number_out_chop END AS "blanksLength16ths",
  greatest(coalesce(v.number_out_deckle, 1), 1) AS "numberOutDeckle",
  greatest(coalesce(cardinality(v.cross_scores_16ths), 0) - 1, 0) AS "crossScoreLines",
  (SELECT count(*) FROM unnest(v.cross_reverse_scores) r
   WHERE r < cardinality(v.cross_scores_16ths))::int AS "reverseScoreLines"`;

const ReorderRow = Schema.Struct({
  id: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  resourceCode: Schema.String,
  piece: SpecRoutePiece,
  complete: Schema.Boolean,
  outside: Schema.Boolean,
  dueBackOn: Schema.NullOr(Schema.String),
  plannedOn: Schema.NullOr(Schema.String),
  sequenceOnDay: Schema.NullOr(Schema.Int),
  dateLocked: Schema.Boolean,
  /** Production is booked on it, or work came back from its supplier. */
  booked: Schema.Boolean,
  /** A shop-floor timer is running on it, or stopped for now and not yet booked. */
  timed: Schema.Boolean,
  /** Work has gone out to its supplier. */
  sent: Schema.Boolean,
  /** On a purchase order that is open or has had work received. */
  ordered: Schema.Boolean,
});
const decodeReorderRows = Schema.decodeUnknownEffect(Schema.Array(ReorderRow));

/** What moving steps on the plan reads: the steps it can touch, and what the moves need. */
const PlanStepRow = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  resourceCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: Schema.NullOr(Schema.String),
  sequenceOnDay: Schema.NullOr(Schema.Int),
  dateLocked: Schema.Boolean,
  complete: Schema.Boolean,
  shippedOut: Schema.Boolean,
  outside: Schema.Boolean,
});
const decodePlanSteps = Schema.decodeUnknownEffect(Schema.Array(PlanStepRow));
const decodeArrearsSteps = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...PlanStepRow.fields, late: Schema.Boolean })),
);
const decodeUndoSteps = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...PlanStepRow.fields, booked: Schema.Boolean })),
);
const PLAN_STEP_COLUMNS = `
  o.id, o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
  (SELECT coalesce(m.planning_resource_code, m.code) FROM machines m
   WHERE m.code = o.machine_code) AS "resourceCode",
  o.operation_code AS "operationCode", o.planned_on::text AS "plannedOn",
  o.sequence_on_day AS "sequenceOnDay", o.date_locked AS "dateLocked",
  o.completed_at IS NOT NULL AS complete, ${shippedOut("j")} AS "shippedOut",
  o.outside_process_code IS NOT NULL AS outside`;

/**
 * Locks steps `o`, read in id order, each after its job `j`, so two planners, or a planner and
 * someone booking, never each hold what the other waits for. A step saved twice in one
 * transaction has its job's key checked again, which takes this same lock on the job: taken
 * later it could wait for a booking that waits for the step. The jobs of the steps being moved
 * are locked first, `FOR NO KEY UPDATE`, which the key locks do not wait for.
 */
const LOCK_STEPS = "FOR KEY SHARE OF j FOR UPDATE OF o";

const decodeMoveJobs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ woNo: Schema.Int, status: Schema.String })),
);
const decodeMovedSteps = decodeJsonRows(
  Schema.Struct({
    id: Schema.Int,
    woNo: Schema.Int,
    machineCode: Schema.String,
    bookingCount: Schema.Int,
    outside: Schema.Boolean,
  }),
);
const decodeMoveMachines = decodeJsonRows(
  Schema.Struct({ ...MachineRow.fields, outsideProcess: Schema.Boolean }),
);
const decodeMoveAlternates = decodeJsonRows(
  Schema.Struct({ machineCode: Schema.String, alternateCode: Schema.String }),
);
const decodeMoveSheets = decodeJsonRows(Schema.Struct({ woNo: Schema.Int, ...SheetRow.fields }));
const decodeMoveTimers = decodeJsonRows(
  Schema.Struct({
    operationId: Schema.Int,
    machineCode: Schema.String,
    operatorName: Schema.String,
  }),
);
/** For the moves asked for (`ask`): their steps, machines and what a change of machine checks. */
const MOVE_FACTS = `
  ${jsonRows(
    `SELECT o.id, o.wo_no AS "woNo", o.machine_code AS "machineCode",
            (SELECT count(*) FROM production_bookings b WHERE b.job_operation_id = o.id)::int
              AS "bookingCount",
            o.outside_process_code IS NOT NULL AS outside
     FROM job_operations o WHERE o.id = ANY (ask.ids)`,
    "x.id",
  )} AS steps,
  ${jsonRows(
    `SELECT ${MACHINE_COLUMNS},
            coalesce((SELECT (oc.attributes->>'outsideProcess')::boolean FROM reference_codes oc
                      WHERE oc.kind = 'operation_code' AND oc.code = m.operation_code), false)
              AS "outsideProcess"
     FROM machines m
     WHERE m.code = ANY (ask.codes)
        OR m.code IN (SELECT s.machine_code FROM job_operations s WHERE s.wo_no = ANY (ask.jobs))`,
    "x.code",
  )} AS machines,
  ${jsonRows(
    `SELECT ma.machine_code AS "machineCode", ma.alternate_code AS "alternateCode"
     FROM machine_alternates ma WHERE ma.alternate_code = ANY (ask.codes)`,
    `x."machineCode"`,
  )} AS alternates,
  ${jsonRows(
    `SELECT o.id AS "operationId", t.machine_code AS "machineCode",
            ${TIMER_OPERATOR} AS "operatorName", t.started_at AS "startedAt"
     FROM ${RUNNING_TIMERS} AND o.id = ANY (ask.ids)`,
    `x."startedAt"`,
  )} AS timers,
  ${jsonRows(
    `SELECT w.wo_no AS "woNo", ${SHEET_COLUMNS}
     FROM works_orders w JOIN parts p ON p.id = w.part_id
     LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
     WHERE w.wo_no = ANY (ask.jobs) AND cardinality(ask.codes) > 0`,
    `x."woNo"`,
  )} AS sheets`;

const PlanRow = Schema.Struct({
  id: Schema.Int,
  machineCode: Schema.String,
  plannedOn: Schema.NullOr(Schema.String),
  dateLocked: Schema.Boolean,
});
const decodePlanRows = Schema.decodeUnknownEffect(Schema.Array(PlanRow));
const decodeReplanRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...PlanRow.fields,
      seq: Schema.Int,
      sequenceOnDay: Schema.NullOr(Schema.Int),
    }),
  ),
);
/** A step's place in its day's run order from 0, as moves give it; the plan counts from 1. */
const placeOf = (step: { readonly sequenceOnDay: number | null }) =>
  step.sequenceOnDay === null ? null : Math.max(0, step.sequenceOnDay - 1);

const ScheduleOpRow = Schema.Struct({
  machineCode: Schema.String,
  plannedOn: Schema.String,
  estimatedHours: Schema.Number,
  completedAt: Schema.NullOr(Schema.Date),
});
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const decodeCount = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ n: Schema.Number, outworkPoNos: Schema.Array(Schema.Int) })),
);

const OnHandPallet = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
});
const decodeOnHand = Schema.decodeUnknownEffect(Schema.Array(OnHandPallet));

/** What completing a job by hand checks: its board, and whether anything was booked. */
const CompletionCheckRow = Schema.Struct({
  boardMissing: Schema.Boolean,
  nothingBooked: Schema.Boolean,
});
const decodeCompletionChecks = Schema.decodeUnknownEffect(Schema.Array(CompletionCheckRow));

const OrderLineLockRow = Schema.Struct({
  status: Schema.String,
  outstanding: Schema.Number,
  /** Closed before all of it shipped. */
  short: Schema.Boolean,
});
const decodeOrderLineLocks = Schema.decodeUnknownEffect(Schema.Array(OrderLineLockRow));

/** Quantities in integer hundredths (the columns are numeric(14, 2)). */
const cents = (value: number) => Math.round(value * 100);

const closed = (status: string) => status === "complete" || status === "cancelled";

/** The highest id an `integer` column holds. */
const MAX_ID = 2_147_483_647;

/** For moves that only take steps off the plan: no day is looked up. */
const NO_CALENDAR: CalendarView = { day: () => ({ hours: 0, catchUp: false }) };

/** Past every planned day: a calendar read to here has all the dated days there are. */
const FAR_AHEAD = "9999-12-31" as IsoDate;

/** At most this many days on one machine schedule. */
const MAX_SCHEDULE_DAYS = 92;

export const listLimit = (limit: number | undefined) => Math.min(limit ?? 100, 500);

/** Finished goods of job `w` in stock, net of reversals. */
const BOOKED_TO_STOCK = `coalesce((SELECT sum(r.quantity) FROM job_receipts r
                                   WHERE r.wo_no = w.wo_no), 0)`;

/**
 * Numbers of the jobs with finished goods still to book to stock: made beyond what is in stock,
 * or complete with nothing in stock. Not once its order line is closed, nor a kit's assembly
 * (`assembleKits`), a sample's job (its boxes go to the customer, never to stock), a whole item
 * bought in (goods in receives it) or a job brought over from OrderlineBOX (its stock came over
 * as pallets).
 *
 * It starts from the open order lines and the jobs without a line, so what was made and booked
 * is never added up for the jobs of finished orders, however many years of them there are.
 */
export const TO_BOOK_TO_STOCK = `
  SELECT w.wo_no FROM (
    SELECT lj.* FROM sales_order_lines l JOIN works_orders lj ON lj.sales_order_line_id = l.id
    WHERE l.status = 'open'
    UNION ALL
    SELECT sj.* FROM works_orders sj WHERE sj.sales_order_line_id IS NULL
      -- A job split from a line's job, only while the line is open.
      AND NOT EXISTS (SELECT 1 FROM works_orders fj JOIN sales_order_lines fl
                        ON fl.id = fj.sales_order_line_id
                      WHERE fj.wo_no = sj.split_from_wo_no AND fl.status <> 'open')
  ) w
  WHERE w.status <> 'cancelled' AND w.spec_sample_id IS NULL
    AND w.created_by IS DISTINCT FROM '${IMPORT_USER.id}'
    AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
    AND ${WHOLE_ITEM_PO} IS NULL
    AND (${MADE_QTY} > ${BOOKED_TO_STOCK} OR (w.status = 'complete' AND ${BOOKED_TO_STOCK} <= 0))`;

/** `%text%` for ILIKE, with the wildcards in `text` taken literally. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(WorksOrderCounts));

/**
 * Works orders: reading jobs, editing their routing, manual planning and closing them out.
 * Bookings and material issues live in `BookingService`.
 */
export class WorksOrderRepo extends Context.Service<
  WorksOrderRepo,
  {
    readonly list: (
      input: ListWorksOrdersInput & Followed,
    ) => Effect.Effect<ReadonlyArray<WorksOrderSummary>>;
    readonly counts: (asOf: IsoDate) => Effect.Effect<WorksOrderCounts>;
    readonly get: (woNo: number) => Effect.Effect<WorksOrder, NotFound>;
    readonly operation: (id: number) => Effect.Effect<JobOperation, NotFound>;
    readonly createStock: (
      input: CreateStockWorksOrderInput,
    ) => Effect.Effect<WorksOrder, NotFound | ValidationFailed, CurrentUser>;
    readonly update: (
      input: UpdateWorksOrderInput,
    ) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    readonly markPrinted: (woNo: number) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    /** `markPrinted` for several, in one save; those it can't be done for are named. */
    readonly markManyPrinted: (woNos: ReadonlyArray<number>) => Effect.Effect<{
      readonly refused: ReadonlyArray<{ readonly woNo: number; readonly message: string }>;
    }>;
    /** Puts an open job on hold, or changes why it is: no timer is started on it. */
    readonly hold: (
      input: HoldWorksOrderInput,
    ) => Effect.Effect<WorksOrder, NotFound | InvalidState, CurrentUser>;
    readonly release: (woNo: number) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    /** Marks a job's CAD as ready, or not. It stops nothing. */
    readonly setCadReady: (
      input: SetJobCadReadyInput,
    ) => Effect.Effect<WorksOrder, NotFound | InvalidState, CurrentUser>;
    readonly addOperation: (
      input: AddJobOperationInput,
    ) => Effect.Effect<
      JobOperation,
      NotFound | InvalidState | ValidationFailed | AlreadyExists | UnknownReference
    >;
    /** The item version the jobs make; refused when they are of more than one. */
    readonly itemOf: (
      woNos: ReadonlyArray<number>,
    ) => Effect.Effect<
      { readonly specNo: string; readonly versionNo: number },
      NotFound | ValidationFailed
    >;
    /** The whole route of jobs with no steps yet, planned on their suggested days. */
    readonly setSteps: (
      input: Pick<SetJobStepsInput, "woNos" | "steps">,
    ) => Effect.Effect<void, NotFound | InvalidState | ValidationFailed | UnknownReference>;
    readonly updateOperation: (
      input: UpdateJobOperationInput,
    ) => Effect.Effect<JobOperation, NotFound | InvalidState | ValidationFailed | UnknownReference>;
    readonly deleteOperation: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
    /** Puts the job's steps in another order (`reorderJobOperations`). */
    readonly reorder: (
      input: ReorderJobOperationsInput,
    ) => Effect.Effect<
      ReadonlyArray<JobOperation>,
      NotFound | InvalidState | ValidationFailed | JobRouteChanged
    >;
    readonly plan: (
      input: PlanOperationInput,
    ) => Effect.Effect<ReadonlyArray<JobOperation>, NotFound | InvalidState>;
    /** The planning board's drag and drop: machine, day and place in the day's run order. */
    readonly move: (
      input: MoveOperationInput,
    ) => Effect.Effect<ReadonlyArray<JobOperation>, NotFound | InvalidState | ValidationFailed>;
    /** Takes an operation off the plan (back to the board's drawer). */
    readonly unplan: (
      id: number,
      was?: PlannedAt,
    ) => Effect.Effect<ReadonlyArray<JobOperation>, NotFound | InvalidState>;
    readonly unplanned: () => Effect.Effect<ReadonlyArray<UnplannedOperation>>;
    readonly schedule: (
      input: MachineScheduleInput,
    ) => Effect.Effect<MachineSchedule, ValidationFailed>;
    /** A machine's outstanding operations planned on or before a day, arrears included. */
    readonly machineJobs: (
      input: MachineJobsInput,
    ) => Effect.Effect<ReadonlyArray<MachineJob>, NotFound>;
    readonly completeOperation: (
      input: CompleteOperationInput,
    ) => Effect.Effect<JobOperation, NotFound | InvalidState, CurrentUser>;
    readonly complete: (
      input: CompleteWorksOrderInput,
    ) => Effect.Effect<WorksOrder, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly reopen: (woNo: number) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    /**
     * Cancels a job nothing was done on, freeing its board; board still on order for it is
     * refused with `BoardOnOrder` unless `boardPo` says what to do with it (`settleJobBoard`).
     */
    readonly cancel: (
      woNo: number,
      boardPo?: CancelLineBoardPo,
    ) => Effect.Effect<WorksOrder, NotFound | InvalidState | BoardOnOrder | Forbidden, CurrentUser>;
    /** The plan after some moves, none of them saved. */
    readonly whatIf: (
      input: PlanWhatIfInput,
    ) => Effect.Effect<PlanWhatIf, NotFound | InvalidState | ValidationFailed>;
    /** The steps whose day moves would change; none of them saved. */
    readonly previewMoves: (
      input: PreviewPlanMovesInput,
    ) => Effect.Effect<ReadonlyArray<PlanShift>, NotFound | InvalidState | ValidationFailed>;
    /** The steps whose day `replan` would change; nothing saved. */
    readonly previewReplan: (
      input: ReplanWorksOrderInput,
    ) => Effect.Effect<ReadonlyArray<PlanShift>, NotFound | InvalidState>;
    /** Puts a bulk move back as it was, all or none; how many steps. */
    readonly undoMoves: (
      input: UndoPlanMovesInput,
    ) => Effect.Effect<number, NotFound | InvalidState>;
    /** Hours planned against hours booked, by planning line and day. */
    readonly planHours: (
      input: PlanHoursInput,
    ) => Effect.Effect<ReadonlyArray<PlanHoursDay>, ValidationFailed>;
    /** Saves moves, all or none; how many, and what puts them back. */
    readonly applyMoves: (
      input: ApplyPlanMovesInput,
    ) => Effect.Effect<PlanMoved, NotFound | InvalidState | ValidationFailed>;
    /** Operations still to do planned before a day. */
    readonly arrears: (input: PlanArrearsInput) => Effect.Effect<ReadonlyArray<ScheduledOperation>>;
    readonly rescheduleArrears: (
      input: RescheduleArrearsInput,
    ) => Effect.Effect<ArrearsMoved, ValidationFailed>;
    /** Re-plans the job's dates (`replanWorksOrder`). */
    readonly replan: (
      input: ReplanWorksOrderInput,
    ) => Effect.Effect<ReadonlyArray<JobOperation>, NotFound | InvalidState>;
  }
>()("rl-one/production/WorksOrderRepo") {
  static readonly layer = Layer.effect(
    WorksOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const calendar = yield* ProductionCalendar;
      const jobs = yield* JobFactory;
      const suggestions = yield* PlanSuggestions;
      const ledger = yield* StockLedger;

      const operationsOf = (woNo: number) =>
        sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o
          WHERE o.wo_no = ${woNo} ORDER BY o.seq
        `.pipe(Effect.flatMap(decodeOperations), Effect.orDie);

      const operation = Effect.fn("WorksOrderRepo.operation")(function* (id: number) {
        const rows = yield* sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o WHERE o.id = ${id}
        `.pipe(Effect.flatMap(decodeOperations), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "JobOperation", key: String(id) });
        return row;
      });

      /** The job with its routing, bookings, issues, receipts and pallets, in one statement. */
      const get = Effect.fn("WorksOrderRepo.get")(function* (woNo: number) {
        const [row] = yield* sql`
          SELECT ${sql.literal(WORKS_ORDER_COLUMNS)}, ${sql.literal(SHEET_COLUMNS)},
                 ${sql.literal(FIT_COLUMNS)}, ${sql.literal(DETAIL_LISTS)},
                 w.job_sheet_void_note AS "jobSheetVoidNote",
                 ${sql.literal(CUSTOMER_ON_STOP)} AS "customerOnStop",
                 -- A split job has a due date of its own: only the line's first job moves the line's.
                 (CASE WHEN w.split_from_wo_no IS NULL
                       THEN ${sql.literal(MOVABLE_LINE("l"))} END) AS "movableLineId",
                 ${sql.literal(DATE_MOVE_JSON("l"))} AS "dateMove",
                 ${sql.literal(ORDER_LINE_QTY_NOW)} AS "orderLineQtyNow",
                 w.split_from_wo_no AS "splitFrom", w.merged_into_wo_no AS "mergedInto",
                 (SELECT json_build_object('source', r.source, 'sourceNo', r.source_no,
                                           'reason', r.reason, 'originalWoNo', r.original_wo_no)
                  FROM ${sql.literal(REDO_JOBS)} r WHERE r.wo_no = w.wo_no) AS "redoFor",
                 ARRAY(SELECT sj.wo_no FROM works_orders sj
                       WHERE sj.split_from_wo_no = w.wo_no AND sj.status <> 'cancelled'
                       ORDER BY sj.wo_no) AS "splitJobs"
          FROM ${sql.literal(WORKS_ORDER_FROM)}
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        const [operations, bookings, materialIssues, receipts, pallets, leftovers] =
          yield* Effect.all([
            decodeJsonOperations(row.operations),
            decodeJsonBookings(row.bookings),
            decodeJsonIssues(row.materialIssues),
            decodeJsonReceipts(row.receipts),
            decodeJsonPallets(row.pallets),
            decodeJsonLeftovers(row.leftovers),
          ]);
        return yield* decodeWorksOrder({
          ...row,
          operations,
          bookings,
          materialIssues,
          receipts,
          pallets,
          leftovers,
        }).pipe(Effect.orDie);
      });

      const list = Effect.fn("WorksOrderRepo.list")(function* (
        input: ListWorksOrdersInput & Followed,
      ) {
        const where = [
          ...followFilters(sql, input, {
            customer: "c.code",
            order: JOB_ORDER_NO,
            job: "w.wo_no",
          }),
        ];
        if (input.status !== undefined) where.push(sql`w.status = ${input.status}`);
        if (input.outstandingOnly) where.push(sql`w.status IN ('open', 'in_progress')`);
        if (input.customerCode !== undefined) where.push(sql`c.code = ${input.customerCode}`);
        if (input.machineCode !== undefined) {
          where.push(sql`EXISTS (SELECT 1 FROM job_operations o WHERE o.wo_no = w.wo_no
                         AND o.machine_code = ${input.machineCode} AND o.completed_at IS NULL
                         AND o.outside_process_code IS NULL)`);
        }
        if (input.currentMachineCode !== undefined) {
          where.push(sql`${sql.literal(NEXT_PLACE)} = ${input.currentMachineCode}`);
        }
        if (input.dueFrom !== undefined) where.push(sql`w.due_on >= ${input.dueFrom}::date`);
        if (input.dueTo !== undefined) where.push(sql`w.due_on <= ${input.dueTo}::date`);
        if (input.lateOn !== undefined) {
          where.push(
            sql`${sql.literal(JOB_NEEDED_BY)} < ${input.lateOn}::date`,
            sql.literal(`NOT ${shippedOut("w")}`),
          );
        }
        if (input.shippedInFull === true) {
          where.push(sql`w.status IN ('open', 'in_progress')`, sql.literal(shippedOut("w")));
        }
        if (input.specNo !== undefined) where.push(sql`s.item_no = ${input.specNo}`);
        if (input.jobSheetPrinted === true) where.push(sql`w.job_sheet_printed_at IS NOT NULL`);
        if (input.jobSheetPrinted === false) where.push(sql`w.job_sheet_printed_at IS NULL`);
        if (input.toBookToStock === true) {
          // ARRAY(…) finds the jobs once, first; as a join the planner checks every job ever made.
          where.push(sql`w.wo_no = ANY(ARRAY(${sql.literal(TO_BOOK_TO_STOCK)}))`);
        }
        const search = input.search?.trim();
        if (search) {
          const like = containing(search);
          where.push(sql`(w.wo_no::text LIKE ${like} OR l.order_no::text LIKE ${like}
                          OR coalesce(nullif(l.customer_po, ''), so.customer_po) ILIKE ${like}
                          OR ${customerMatches(sql, "c.code", like)}
                          OR p.part_no ILIKE ${like} OR ${containsSized(sql, "p.description", search)}
                          OR ${containsSized(sql, "l.description", search)}
                          OR ${containsSized(sql, "v.description", search)})`);
        }
        const order = input.newestFirst ? sql`w.due_on DESC, w.wo_no DESC` : sql`w.due_on, w.wo_no`;
        return yield* sql`
          SELECT ${sql.literal(WORKS_ORDER_COLUMNS)} FROM ${sql.literal(WORKS_ORDER_FROM)}
          WHERE ${sql.and(where)}
          ORDER BY ${order}
          LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
      });

      const counts = Effect.fn("WorksOrderRepo.counts")(function* (asOf: IsoDate) {
        // Two reads: outstanding jobs, and those that could still need booking to stock, rather
        // than adding up every job ever made.
        const rows = yield* sql`
          SELECT t.*,
                 (SELECT count(*)::int FROM (${sql.literal(TO_BOOK_TO_STOCK)}) b) AS "toBookToStock"
          FROM (
            SELECT count(*) FILTER (WHERE w.status = 'open')::int AS open,
                   count(*) FILTER (WHERE w.status = 'in_progress')::int AS "inProgress",
                   count(*) FILTER (WHERE w.due_on >= ${asOf}::date
                                      AND w.due_on <= ${asOf}::date + 7)::int AS "dueThisWeek",
                   count(*) FILTER (WHERE ${sql.literal(JOB_NEEDED_BY)} < ${asOf}::date
                                      AND NOT ${sql.literal(shippedOut("w"))})::int AS late,
                   count(*) FILTER (WHERE w.job_sheet_printed_at IS NULL)::int AS "sheetsToPrint"
            FROM works_orders w
            WHERE w.status IN ('open', 'in_progress')
          ) t
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        return rows[0]!;
      });

      /** Lock a job for a write; fails if it does not exist. */
      const lockJob = Effect.fn("WorksOrderRepo.lockJob")(function* (woNo: number) {
        const rows = yield* sql`
          SELECT wo_no AS "woNo", status, quantity::float8 AS quantity, part_id AS "partId",
                 due_on::text AS "dueOn", sales_order_line_id AS "salesOrderLineId"
          FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeJobRows), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        return row;
      });

      const requireOpen = (job: { woNo: number; status: string }) =>
        closed(job.status)
          ? Effect.fail(
              new InvalidState({
                entity: "WorksOrder",
                key: String(job.woNo),
                message: `job is ${job.status}`,
              }),
            )
          : Effect.void;

      /** Lock an operation and its job for a write: the job first, as every plan write does. */
      const lockOperation = Effect.fn("WorksOrderRepo.lockOperation")(function* (id: number) {
        const rows = yield* sql`
          SELECT o.id, o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.setup_minutes AS "setupMinutes",
                 o.run_speed::float8 AS "runSpeed", o.operators,
                 o.planned_qty::float8 AS "plannedQty", o.planned_on::text AS "plannedOn",
                 o.outside_process_code AS "outsideProcessCode",
                 o.completed_at IS NOT NULL AS complete,
                 w.status AS "jobStatus",
                 (SELECT count(*) FROM production_bookings b WHERE b.job_operation_id = o.id)::int
                   AS "bookingCount",
                 NOT EXISTS (SELECT 1 FROM job_operations n
                             WHERE n.wo_no = o.wo_no AND n.seq > o.seq) AS last,
                 o.outside_process_code IS NOT NULL AS outside,
                 ARRAY(SELECT DISTINCT pl.po_no FROM purchase_order_lines pl
                       WHERE pl.job_operation_id = o.id AND pl.status <> 'cancelled'
                         AND (pl.status <> 'complete' OR pl.received_qty > 0)
                       ORDER BY pl.po_no) AS "outworkPoNos",
                 EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
                   AS "isKit"
          FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
          WHERE o.id = ${id}
          FOR UPDATE OF w, o
        `.pipe(Effect.flatMap(decodeOperationLocks), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "JobOperation", key: String(id) });
        return row;
      });

      const opState = (id: number, message: string) =>
        new InvalidState({ entity: "JobOperation", key: String(id), message });

      /** A step done outside is ordered, not planned on a machine. */
      const requireInHouse = (op: { readonly id: number; readonly outside: boolean }) =>
        op.outside
          ? Effect.fail(opState(op.id, "a supplier does this step, so it is not planned"))
          : Effect.void;

      /** A step with a supplier stays as it is until its purchase order is cancelled. */
      const requireNotOrdered = (op: {
        readonly id: number;
        readonly outworkPoNos: ReadonlyArray<number>;
      }) =>
        op.outworkPoNos.length > 0
          ? Effect.fail(opState(op.id, `the step is on PO ${op.outworkPoNos.join(", ")}`))
          : Effect.void;

      const findMachine = (code: string) =>
        sql`
          SELECT ${sql.literal(MACHINE_COLUMNS)} FROM machines m WHERE m.code = ${code}
        `.pipe(
          Effect.flatMap(decodeMachines),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /** The job's board sheet, as `get` reads it; null when the spec does not say. */
      const sheetOf = (woNo: number) =>
        sql`
          SELECT ${sql.literal(SHEET_COLUMNS)}
          FROM works_orders w JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          WHERE w.wo_no = ${woNo}
        `.pipe(
          Effect.flatMap(decodeSheets),
          Effect.map(([row]) => sheetSize(row)),
          Effect.orDie,
        );

      const machineDefaults = Effect.fn("WorksOrderRepo.machineDefaults")(function* (code: string) {
        const row = yield* findMachine(code);
        if (!row) return yield* new NotFound({ entity: "Machine", key: code });
        return row;
      });

      /**
       * The machine a supplier's step stands on until somebody brings it in-house: ours that does
       * the work, by its code, operation, name or capability; else the one of the step before it.
       */
      const machineForProcess = Effect.fn("WorksOrderRepo.machineForProcess")(function* (
        woNo: number,
        seq: number,
        process: string,
      ) {
        return yield* outsideMachine(
          sql,
          process,
          sql`(SELECT max(o.seq) FROM job_operations o
               WHERE o.wo_no = ${woNo} AND o.machine_code = m.code AND o.seq < ${seq})`,
        );
      });

      const createStock = Effect.fn("WorksOrderRepo.createStock")(function* (
        input: CreateStockWorksOrderInput,
      ) {
        const woNo = yield* Effect.gen(function* () {
          const parts = yield* sql<{ kind: string; sampleOnly: boolean }>`
            SELECT p.kind,
                   (coalesce(v.status NOT IN ('approved', 'live'), false)
                    AND ${sql.literal(SAMPLE_ONLY_PART("p"))}) AS "sampleOnly"
            FROM parts p LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE p.id = ${input.partId}
          `;
          const [part] = parts;
          if (!part) return yield* new NotFound({ entity: "Part", key: String(input.partId) });
          if (part.kind !== "finished") {
            return yield* new ValidationFailed({
              message: "a job needs a finished part (an item version)",
            });
          }
          if (part.sampleOnly) {
            // Its part is there only because a sample of it was made.
            return yield* new ValidationFailed({
              message: "the item is not approved yet: only a sample of it can be made",
            });
          }
          const woNo = yield* sequences.next("job");
          yield* jobs.create({
            woNo,
            salesOrderLineId: null,
            partId: input.partId,
            quantity: input.quantity,
            dueOn: input.dueOn,
            jobNotes: input.jobNotes,
            specialRequirements: input.specialRequirements,
          });
          yield* setStockCost(sql, woNo);
          return woNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      /** Refuses a job's form when what it showed has changed since; the job is locked. */
      const refuseChangedJob = Effect.fnUntraced(function* (input: {
        readonly woNo: number;
        readonly opened?: Readonly<Record<string, unknown>> | undefined;
      }) {
        if (input.opened === undefined) return;
        const [now] = yield* sql<Record<string, unknown>>`
          SELECT w.job_notes AS "jobNotes", w.special_requirements AS "specialRequirements",
                 w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
                 ${sql.literal(JOB_RUSH)} AS rush,
                 CASE WHEN w.held_at IS NOT NULL THEN w.hold_reason END AS reason
          FROM works_orders w WHERE w.wo_no = ${input.woNo}
        `;
        yield* refuseChanged({ entity: "WorksOrder", key: String(input.woNo) }, input, now ?? {});
      });

      const update = Effect.fn("WorksOrderRepo.update")(function* (input: UpdateWorksOrderInput) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(input.woNo);
          yield* requireOpen(job);
          yield* refuseChangedJob(input);
          const patch: Record<string, unknown> = {};
          if (input.jobNotes !== undefined) patch.job_notes = input.jobNotes;
          if (input.specialRequirements !== undefined) {
            patch.special_requirements = input.specialRequirements;
          }
          if (input.quantity !== undefined) patch.quantity = input.quantity;
          if (input.dueOn !== undefined) patch.due_on = input.dueOn;
          if (Object.keys(patch).length > 0) {
            const quantity = input.quantity ?? job.quantity;
            const dueOn = input.dueOn ?? job.dueOn;
            const voided = yield* voidSheetFor(sql, job, { quantity, dueOn });
            const said = [
              ...(quantity === job.quantity ? [] : [quantityMove(job.quantity, quantity)]),
              ...(dueOn === job.dueOn ? [] : [dueMove(job.dueOn, dueOn)]),
            ];
            const late = dueOn === job.dueOn ? null : yield* plannedAfterDue(sql, job.woNo, dueOn);
            if (late !== null) said.push(late);
            if (said.length > 0) {
              yield* noteJobChange(sql, job.woNo, `${said.join(". ")}.${voided ? REPRINT : ""}`);
            }
            yield* sql`UPDATE works_orders SET ${sql.update(patch)} WHERE wo_no = ${job.woNo}`;
          }
          if (input.rush !== undefined) {
            // The order line says it for its job, and a kit for its components (`JOB_RUSH`).
            yield* sql`
              WITH root AS (
                SELECT r.wo_no, job_line_id(r.sales_order_line_id, r.split_from_wo_no) AS line_id
                FROM works_orders w
                JOIN works_orders r ON r.wo_no = coalesce(w.kit_wo_no, w.wo_no)
                WHERE w.wo_no = ${job.woNo}
              ), line AS (
                UPDATE sales_order_lines SET rush = ${input.rush}
                WHERE id = (SELECT line_id FROM root) AND rush <> ${input.rush}
              )
              UPDATE works_orders w SET rush = ${input.rush} AND root.line_id IS NULL
              FROM root WHERE w.wo_no = root.wo_no
                AND w.rush <> (${input.rush} AND root.line_id IS NULL)
            `;
          }
          if (input.quantity !== undefined) {
            yield* sql`
              UPDATE job_operations SET planned_qty = ${input.quantity}
              WHERE wo_no = ${job.woNo} AND completed_at IS NULL
            `;
            if (input.quantity !== job.quantity) yield* setStockCost(sql, job.woNo);
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.woNo));
      });

      const markPrinted = Effect.fn("WorksOrderRepo.markPrinted")(function* (woNo: number) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(woNo);
          if (job.status === "cancelled") yield* requireOpen(job);
          yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${woNo}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      const markManyPrinted = Effect.fn("WorksOrderRepo.markManyPrinted")(function* (
        woNos: ReadonlyArray<number>,
      ) {
        return yield* Effect.gen(function* () {
          // Locked lowest number first, as everything that takes several jobs does.
          const found = yield* sql<{ woNo: number; status: string }>`
            SELECT wo_no AS "woNo", status FROM works_orders
            WHERE ${sql.in("wo_no", [...new Set(woNos)])} ORDER BY wo_no FOR UPDATE
          `;
          const live = found.filter((j) => j.status !== "cancelled").map((j) => j.woNo);
          if (live.length > 0) {
            yield* sql`
              UPDATE works_orders SET job_sheet_printed_at = now() WHERE ${sql.in("wo_no", live)}
            `;
          }
          return {
            refused: woNos
              .filter((woNo) => !live.includes(woNo))
              .map((woNo) => ({
                woNo,
                message: found.some((j) => j.woNo === woNo) ? "it is cancelled" : "it is gone",
              })),
          };
        }).pipe(sql.withTransaction, Effect.orDie);
      });

      const hold = Effect.fn("WorksOrderRepo.hold")(function* (input: HoldWorksOrderInput) {
        yield* Effect.gen(function* () {
          yield* requireOpen(yield* lockJob(input.woNo));
          yield* refuseChangedJob(input);
          // A new reason keeps the day the hold began.
          yield* sql`
            UPDATE works_orders
            SET held_at = coalesce(held_at, now()), held_by = ${yield* actorId},
                hold_reason = ${input.reason}
            WHERE wo_no = ${input.woNo}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.woNo));
      });

      const release = Effect.fn("WorksOrderRepo.release")(function* (woNo: number) {
        yield* Effect.gen(function* () {
          yield* requireOpen(yield* lockJob(woNo));
          yield* sql`
            UPDATE works_orders SET held_at = NULL, held_by = NULL, hold_reason = NULL
            WHERE wo_no = ${woNo}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      const setCadReady = Effect.fn("WorksOrderRepo.setCadReady")(function* (
        input: SetJobCadReadyInput,
      ) {
        yield* Effect.gen(function* () {
          yield* requireOpen(yield* lockJob(input.woNo));
          // Marked again, it keeps who marked it first and when.
          yield* input.ready
            ? sql`
                UPDATE works_orders SET cad_ready_at = now(), cad_ready_by = ${yield* actorId}
                WHERE wo_no = ${input.woNo} AND cad_ready_at IS NULL
              `
            : sql`
                UPDATE works_orders SET cad_ready_at = NULL, cad_ready_by = NULL
                WHERE wo_no = ${input.woNo}
              `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.woNo));
      });

      /** A step's columns, the machine's standards wherever the step names none. */
      const stepRow = Effect.fn("WorksOrderRepo.stepRow")(function* (
        woNo: number,
        step: Omit<SpecRouteOpInput, "machineCode"> & { readonly machineCode?: string | undefined },
        sheet: SheetSize | null,
      ) {
        const stand =
          step.machineCode === undefined && step.outsideProcessCode
            ? yield* machineForProcess(woNo, step.seq, step.outsideProcessCode)
            : null;
        const machineCode = step.machineCode ?? stand?.code;
        if (machineCode === undefined) {
          return yield* new ValidationFailed({ message: "choose the machine the step runs on" });
        }
        const machine = yield* machineDefaults(machineCode);
        yield* references.check("operationCode", "operation_code", step.operationCode);
        // A machine only standing in for a supplier's work does not say what the work is.
        const operationCode =
          step.operationCode !== undefined
            ? step.operationCode
            : stand?.does === false
              ? null
              : machine.operationCode;
        // A supplier's operation (WIPm003 outside process) is always outwork.
        const outside = yield* outsideProcessOf(sql, {
          operationCode,
          machineCode,
          outsideProcessCode: step.outsideProcessCode,
        });
        yield* references.check("outsideProcessCode", "outside_process", outside);
        return {
          seq: step.seq,
          machine_code: machineCode,
          operation_code: operationCode,
          setup_minutes: step.setupMinutes ?? machine.setupMinutes,
          run_speed: step.runSpeed ?? machine.runSpeed,
          operators: step.operators ?? standardCrew(machine, sheet),
          piece: step.piece ?? "outer",
          outside_process_code: outside,
        };
      });

      const itemOf = Effect.fn("WorksOrderRepo.itemOf")(function* (woNos: ReadonlyArray<number>) {
        const rows = yield* sql<{ woNo: number; specNo: string | null; versionNo: number | null }>`
          SELECT w.wo_no AS "woNo", s.item_no AS "specNo", v.version_no AS "versionNo"
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id
          WHERE w.wo_no IN ${sql.in(woNos)}
        `.pipe(Effect.orDie);
        const missing = woNos.find((woNo) => !rows.some((r) => r.woNo === woNo));
        if (missing !== undefined) {
          return yield* new NotFound({ entity: "WorksOrder", key: String(missing) });
        }
        const first = rows[0]!;
        const { specNo, versionNo } = first;
        if (specNo === null || versionNo === null) {
          return yield* new ValidationFailed({ message: `job ${first.woNo} is not for an item` });
        }
        const other = rows.find((r) => r.specNo !== specNo || r.versionNo !== versionNo);
        if (other) {
          return yield* new ValidationFailed({
            message: `jobs ${first.woNo} and ${other.woNo} are not for the same item`,
          });
        }
        return { specNo, versionNo };
      });

      const setSteps = Effect.fn("WorksOrderRepo.setSteps")(function* (
        input: Pick<SetJobStepsInput, "woNos" | "steps">,
      ) {
        if (new Set(input.steps.map((s) => s.seq)).size !== input.steps.length) {
          return yield* new ValidationFailed({ message: "two steps have the same sequence" });
        }
        yield* Effect.gen(function* () {
          for (const woNo of [...new Set(input.woNos)].sort((a, b) => a - b)) {
            const job = yield* lockJob(woNo);
            yield* requireOpen(job);
            if ((yield* operationsOf(woNo)).length > 0) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(woNo),
                message: "the job has steps already: change them on the job",
              });
            }
            const sheet = yield* sheetOf(woNo);
            for (const step of input.steps) {
              yield* sql`INSERT INTO job_operations ${sql.insert({
                ...(yield* stepRow(woNo, step, sheet)),
                wo_no: woNo,
                planned_qty: job.quantity,
              })}`;
            }
            yield* voidJobSheet(sql, woNo, "its steps were added");
            yield* suggestions.plan(woNo);
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const addOperation = Effect.fn("WorksOrderRepo.addOperation")(function* (
        input: AddJobOperationInput,
      ) {
        const id = yield* Effect.gen(function* () {
          const job = yield* lockJob(input.woNo);
          yield* requireOpen(job);
          const step = yield* stepRow(job.woNo, input, yield* sheetOf(job.woNo));
          const outside = step.outside_process_code;
          if (outside !== null && input.plannedOn !== undefined) {
            return yield* new ValidationFailed({
              message: "a step done outside is not planned on a machine",
            });
          }
          const ops = yield* operationsOf(job.woNo);
          if (ops.some((o) => o.seq === input.seq)) {
            return yield* new AlreadyExists({
              entity: "JobOperation",
              key: `${job.woNo}/${input.seq}`,
            });
          }
          if (ops.some((o) => o.seq > input.seq && o.bookingCount > 0)) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(job.woNo),
              message: "a later operation already has bookings",
            });
          }
          const plannedOn =
            input.plannedOn === undefined
              ? null
              : yield* calendar.planDay(step.machine_code, input.plannedOn);
          const rows = yield* sql<{ id: number }>`
            INSERT INTO job_operations ${sql.insert({
              ...step,
              wo_no: job.woNo,
              planned_qty: job.quantity,
              planned_on: plannedOn,
            })}
            RETURNING id
          `;
          const id = rows[0]!.id;
          // A step added to a job that is already planned goes on its suggested day, as a new
          // job's steps do. A route being built step by step on an unplanned job stays
          // unplanned until it is whole: its suggestions are then accepted together.
          if (plannedOn === null && outside === null && ops.some((o) => o.plannedOn !== null)) {
            yield* suggestions.plan(job.woNo, [id]);
          }
          return id;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(operation(id));
      });

      const updateOperation = Effect.fn("WorksOrderRepo.updateOperation")(function* (
        input: UpdateJobOperationInput,
      ) {
        let resnapped: IsoDate | null = null;
        yield* Effect.gen(function* () {
          const op = yield* lockOperation(input.operationId);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          yield* refuseChanged({ entity: "JobOperation", key: String(op.id) }, input, op);
          const patch: Record<string, unknown> = {};
          if (input.machineCode !== undefined && input.machineCode !== op.machineCode) {
            if (op.bookingCount > 0) {
              return yield* opState(op.id, "an operation with bookings cannot change machine");
            }
            yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
            // A move takes the new machine's standards unless the request says otherwise,
            // and a planned date moves to a day the new machine works.
            const target = yield* machineDefaults(input.machineCode);
            Object.assign(patch, standardsOf(target, yield* sheetOf(op.woNo)));
            const [current] = yield* sql<{ plannedOn: string | null }>`
              SELECT planned_on::text AS "plannedOn" FROM job_operations WHERE id = ${op.id}
            `;
            if (current?.plannedOn && !op.outside) {
              const plannedOn = yield* calendar.planDay(target.code, current.plannedOn as IsoDate);
              if (plannedOn !== current.plannedOn) {
                patch.planned_on = plannedOn;
                resnapped = plannedOn;
              }
            }
          }
          // Booked time is costed with the step's crew and speed, and reported against its
          // setup and operation: once work is booked they stay, as the machine does.
          const figuresChange =
            (input.operationCode !== undefined && input.operationCode !== op.operationCode) ||
            (input.setupMinutes !== undefined && input.setupMinutes !== op.setupMinutes) ||
            (input.runSpeed !== undefined && input.runSpeed !== op.runSpeed) ||
            (input.operators !== undefined && input.operators !== op.operators);
          if (figuresChange && op.bookingCount > 0) {
            return yield* opState(
              op.id,
              "an operation with bookings keeps its operation, setup, speed and crew",
            );
          }
          if (input.operationCode !== undefined) {
            yield* references.check("operationCode", "operation_code", input.operationCode);
            // A timer on the step was started under the old operation's rules (timed at all,
            // or beside other jobs: WIPm003), so the operation stays until it stops.
            if (input.operationCode !== op.operationCode) {
              yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
            }
            patch.operation_code = input.operationCode;
          }
          if (input.setupMinutes !== undefined) patch.setup_minutes = input.setupMinutes;
          if (input.runSpeed !== undefined) patch.run_speed = input.runSpeed;
          if (input.operators !== undefined) patch.operators = input.operators;
          if (input.plannedQty !== undefined) patch.planned_qty = input.plannedQty;
          if (input.outsideProcessCode !== undefined) {
            yield* references.check(
              "outsideProcessCode",
              "outside_process",
              input.outsideProcessCode,
            );
            yield* requireNotOrdered(op);
            if (input.outsideProcessCode !== null && !op.outside) {
              if (op.bookingCount > 0) {
                return yield* opState(op.id, "an operation with bookings cannot be sent outside");
              }
              yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
              Object.assign(patch, { planned_on: null, sequence_on_day: null, date_locked: false });
            }
            patch.outside_process_code = input.outsideProcessCode;
          }
          // The operation the step ends up with: a cleared one (null) is none, not the old one.
          const newOperationCode = (
            "operation_code" in patch ? patch.operation_code : op.operationCode
          ) as string | null;
          // A step that ends up on a supplier's operation (WIPm003 outside process) goes out.
          if (
            !op.outside &&
            patch.outside_process_code === undefined &&
            (patch.operation_code !== undefined || patch.machine_code !== undefined)
          ) {
            const outside = yield* outsideProcessOf(sql, {
              operationCode: newOperationCode,
              machineCode: (patch.machine_code ?? op.machineCode) as string,
              outsideProcessCode: undefined,
            });
            if (outside !== null) {
              if (op.bookingCount > 0) {
                return yield* opState(op.id, "an operation with bookings cannot be sent outside");
              }
              yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
              Object.assign(patch, {
                outside_process_code: outside,
                planned_on: null,
                sequence_on_day: null,
                date_locked: false,
              });
            }
          } else if (op.outside && patch.outside_process_code === null) {
            const operationCode = newOperationCode;
            const flags = yield* operationFlags(
              sql,
              operationCode,
              (patch.machine_code ?? op.machineCode) as string,
            );
            if (flags.outsideProcess) {
              return yield* new ValidationFailed({
                message: `${operationCode} operations are done by a supplier; change the step's operation to bring it in-house`,
              });
            }
          }
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${op.id}`;
          }
          if (resnapped !== null && patch.planned_on === resnapped) {
            yield* pushLater(op, resnapped);
          }
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* Effect.orDie(operation(input.operationId));
      });

      const deleteOperation = Effect.fn("WorksOrderRepo.deleteOperation")(function* (id: number) {
        yield* Effect.gen(function* () {
          const op = yield* lockOperation(id);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (op.bookingCount > 0) {
            return yield* opState(id, "an operation with bookings cannot be deleted");
          }
          if (op.complete) return yield* opState(id, "operation is complete");
          yield* requireNotOrdered(op);
          yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
          yield* sql`DELETE FROM job_operations WHERE id = ${id}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      /**
       * Puts the job's steps in the order `to`, if they are still in the order `from`. The plan
       * follows (`reorderedPlan`); everything else that depends on the order (the current step,
       * the last step, what is loaded) is worked out from the step numbers as it is read.
       */
      const reorder = Effect.fn("WorksOrderRepo.reorder")(function* (
        input: ReorderJobOperationsInput,
      ) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(input.woNo);
          yield* requireOpen(job);
          const before = yield* sql`
            SELECT o.id, o.seq, o.machine_code AS "machineCode", o.piece,
                   coalesce(m.planning_resource_code, m.code) AS "resourceCode",
                   o.completed_at IS NOT NULL AS complete,
                   o.outside_process_code IS NOT NULL AS outside,
                   ${sql.literal(dueBack("o"))}::text AS "dueBackOn",
                   o.planned_on::text AS "plannedOn", o.sequence_on_day AS "sequenceOnDay",
                   o.date_locked AS "dateLocked",
                   (o.booked_qty > 0 OR o.scrapped_qty > 0 OR EXISTS (
                      SELECT 1 FROM production_bookings b WHERE b.job_operation_id = o.id))
                     AS booked,
                   EXISTS (SELECT 1 FROM production_timers t WHERE t.job_operation_id = o.id
                           AND (t.stopped_at IS NULL OR (t.held AND t.booking_id IS NULL)))
                     AS timed,
                   coalesce((SELECT sum(s.quantity) FROM outwork_sends s
                             JOIN purchase_order_lines sl ON sl.id = s.po_line_id
                             WHERE sl.job_operation_id = o.id AND sl.status <> 'cancelled'), 0) > 0
                     AS sent,
                   EXISTS (SELECT 1 FROM purchase_order_lines pl
                           WHERE pl.job_operation_id = o.id AND pl.status <> 'cancelled'
                             AND (pl.status <> 'complete' OR pl.received_qty > 0)) AS ordered
            FROM job_operations o JOIN machines m ON m.code = o.machine_code
            WHERE o.wo_no = ${job.woNo}
            ORDER BY o.seq
            FOR UPDATE OF o
          `.pipe(Effect.flatMap(decodeReorderRows));
          const same = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
            a.length === b.length && a.every((id, i) => id === b[i]);
          const ids = before.map((s) => s.id);
          if (!same(input.from, ids)) return yield* new JobRouteChanged({ woNo: job.woNo });
          const byId = new Map(before.map((s) => [s.id, s]));
          const after = input.to.flatMap((id) => byId.get(id) ?? []);
          if (input.to.length !== ids.length || new Set(after).size !== ids.length) {
            return yield* new ValidationFailed({
              message: "the new order needs each of the job's steps once",
            });
          }
          if (same(input.to, ids)) return;

          const refuse = (message: string) =>
            new InvalidState({ entity: "WorksOrder", key: String(job.woNo), message });
          const name = (s: { readonly seq: number; readonly machineCode: string }) =>
            `step ${s.seq} (${s.machineCode})`;
          // Work has begun up to here: these stay, and nothing goes ahead of them.
          const begun = before.findLastIndex((s) => s.complete || s.booked || s.timed || s.sent);
          const step = before[begun];
          if (step && !same(input.to.slice(0, begun + 1), ids.slice(0, begun + 1))) {
            const why = step.complete
              ? "is complete"
              : step.booked
                ? "has bookings"
                : step.timed
                  ? "has a timer on it"
                  : "is with its supplier";
            return yield* refuse(
              `${name(step)} ${why}, so it and the steps before it stay where they are`,
            );
          }
          // Each was ordered to leave and come back in turn.
          const ordered = (steps: typeof before) => steps.filter((s) => s.ordered);
          const crossed = ordered(after).find((s, i) => s !== ordered(before)[i]);
          if (crossed) {
            return yield* refuse(
              `${name(crossed)} and another step are both on purchase orders, so they stay in that order`,
            );
          }
          // A laminated box's sleeve is needed by an outer step after it (`stepSql.ts`).
          const joins = (steps: typeof before) => {
            const sleeve = steps.findLastIndex((s) => s.piece === "inner");
            return sleeve < 0 || steps.slice(sleeve + 1).some((s) => s.piece === "outer");
          };
          if (joins(before) && !joins(after)) {
            return yield* refuse(
              "the inner sleeve is made before the box it goes in is finished: keep a step of the outer after it",
            );
          }

          const today = businessDate();
          const days = [
            today,
            ...before.flatMap((s) => [s.plannedOn, s.dueBackOn].filter((d) => d !== null)),
          ].sort();
          const view = yield* calendar.view(
            [...new Set(before.map((s) => s.machineCode))],
            addDays(days[0]!, -370),
            addDays(days[days.length - 1]!, 370),
          );
          const plan = reorderedPlan(before, after, view, today);
          if (plan._tag === "LockedDay") {
            return yield* refuse(
              `${name(plan.locked)} is locked on ${plan.locked.plannedOn === null ? "?" : dateText(plan.locked.plannedOn)} and ${name(plan.step)} can't be done before then; unlock its day first`,
            );
          }
          const seqs = reorderedSeqs(after);
          const changes = (s: ReorderStep) => {
            const patch: Record<string, unknown> = {};
            if (seqs.get(s.id) !== s.seq) patch.seq = seqs.get(s.id);
            const slot = plan.slots.get(s.id);
            if (slot && slot.plannedOn !== s.plannedOn) patch.planned_on = slot.plannedOn;
            if (slot && slot.sequenceOnDay !== s.sequenceOnDay) {
              patch.sequence_on_day = slot.sequenceOnDay;
            }
            return patch;
          };
          for (const s of after) {
            const patch = changes(s);
            if (Object.keys(patch).length === 0) continue;
            yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${s.id}`;
          }
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* operationsOf(input.woNo);
      });

      type Placed = {
        readonly id: number;
        readonly woNo: number;
        readonly plannedOn: string | null;
        readonly machineCode: string;
      };

      /** The step is no longer where the change to it found it. */
      const movedSince = (was: PlannedAt | undefined, now: Placed) =>
        was !== undefined &&
        (was.plannedOn !== now.plannedOn || was.machineCode !== now.machineCode);

      const movedMeanwhile = (moved: ReadonlyArray<Placed>) =>
        new InvalidState({
          entity: "JobOperation",
          key: String(moved[0]!.id),
          message: `Somebody else changed the plan meanwhile: ${moved
            .map(
              (o) =>
                `job ${o.woNo} is now ${o.plannedOn ? `on ${o.machineCode}, ${dateText(o.plannedOn as IsoDate)}` : "off the plan"}`,
            )
            .join("; ")}`,
        });

      const refuseMoved = (was: PlannedAt | undefined, now: Placed) =>
        movedSince(was, now) ? Effect.fail(movedMeanwhile([now])) : Effect.void;

      /**
       * Moves the job's later planned operations that are not locked so none runs before the
       * one planned on `plannedOn`: each goes to its machine's next working day after the
       * operation before it. Joins the caller's transaction.
       */
      const pushLater = Effect.fn("WorksOrderRepo.pushLater")(function* (
        op: { readonly woNo: number; readonly seq: number },
        plannedOn: IsoDate,
      ) {
        const later = yield* sql`
          SELECT o.id, o.machine_code AS "machineCode", o.planned_on::text AS "plannedOn",
                 o.date_locked AS "dateLocked"
          FROM job_operations o
          WHERE o.wo_no = ${op.woNo} AND o.seq > ${op.seq} AND o.completed_at IS NULL
          ORDER BY o.seq
          FOR UPDATE
        `.pipe(Effect.flatMap(decodePlanRows));
        if (!later.some((s) => !s.dateLocked && s.plannedOn !== null && s.plannedOn < plannedOn)) {
          return;
        }
        const machines = [...new Set(later.map((s) => s.machineCode))];
        const view = yield* calendar.view(machines, plannedOn, FAR_AHEAD);
        const pushed = pushedLater(later, plannedOn, view);
        yield* sql`
          UPDATE job_operations o SET planned_on = x.planned_on
          FROM unnest(${pushed.map((p) => p.id)}::int[],
                      ${pushed.map((p) => p.plannedOn)}::date[]) AS x(id, planned_on)
          WHERE o.id = x.id
        `;
      });

      const plan = Effect.fn("WorksOrderRepo.plan")(function* (input: PlanOperationInput) {
        const woNo = yield* Effect.gen(function* () {
          const op = yield* lockOperation(input.operationId);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          yield* requireInHouse(op);
          const plannedOn = yield* calendar.planDay(op.machineCode, input.plannedOn);
          // On that day already: the same change sent again.
          if (op.plannedOn !== plannedOn) yield* refuseMoved(input.was, op);
          const patch: Record<string, unknown> = { planned_on: plannedOn };
          if (input.sequenceOnDay !== undefined) patch.sequence_on_day = input.sequenceOnDay;
          if (input.lock !== undefined) patch.date_locked = input.lock;
          yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${op.id}`;
          if (input.pushLater ?? true) yield* pushLater(op, plannedOn);
          return op.woNo;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* operationsOf(woNo);
      });

      /**
       * The days a re-plan puts the job's in-house steps still to do on, in order, with the day
       * each is on now. From `startOn`: the first on it (or its machine's next working day), each
       * later one on its machine's next normal working day after the step before. With no
       * `startOn`: worked back from the due date, as a new job is planned. A locked date stays
       * and the next steps follow it. Locks the job and its steps: joins the caller's transaction.
       */
      const replanDays = Effect.fn("WorksOrderRepo.replanDays")(function* (
        input: ReplanWorksOrderInput,
      ) {
        const job = yield* lockJob(input.woNo);
        yield* requireOpen(job);
        const steps = yield* sql`
          SELECT o.id, o.seq, o.machine_code AS "machineCode", o.planned_on::text AS "plannedOn",
                 o.sequence_on_day AS "sequenceOnDay", o.date_locked AS "dateLocked"
          FROM job_operations o
          WHERE o.wo_no = ${job.woNo} AND o.completed_at IS NULL
            AND o.outside_process_code IS NULL
          ORDER BY o.seq
          FOR UPDATE
        `.pipe(Effect.flatMap(decodeReplanRows));
        for (const was of input.was ?? []) {
          const now = steps.find((s) => s.id === was.operationId);
          if (now) yield* refuseMoved(was, { ...now, woNo: job.woNo });
        }
        if (steps.length === 0) {
          return yield* new InvalidState({
            entity: "WorksOrder",
            key: String(job.woNo),
            message: "the job has no steps left to plan",
          });
        }
        if (input.startOn === undefined) {
          const days = new Map(
            (yield* suggestions.afresh(job.woNo)).map((s) => [s.operationId, s.suggestedOn]),
          );
          return steps.map((step) => ({
            step,
            day: days.get(step.id) ?? (step.plannedOn as IsoDate | null),
          }));
        }
        const planned: Array<{ step: (typeof steps)[number]; day: IsoDate | null }> = [];
        let previous: IsoDate | null = null;
        for (const step of steps) {
          const day: IsoDate =
            step.dateLocked && step.plannedOn !== null
              ? (step.plannedOn as IsoDate)
              : previous === null
                ? yield* calendar.planDay(step.machineCode, input.startOn)
                : yield* calendar.nextWorkingDay(step.machineCode, previous, { after: true });
          planned.push({ step, day });
          previous = day;
        }
        return planned;
      });

      const replan = Effect.fn("WorksOrderRepo.replan")(function* (input: ReplanWorksOrderInput) {
        yield* Effect.gen(function* () {
          for (const { step, day } of yield* replanDays(input)) {
            if (day === step.plannedOn) continue;
            yield* sql`
              UPDATE job_operations SET planned_on = ${day}, sequence_on_day = NULL
              WHERE id = ${step.id}
            `;
          }
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* operationsOf(input.woNo);
      });

      const dueOnOf = Effect.fnUntraced(function* (woNos: ReadonlyArray<number>) {
        const rows = yield* sql<{ woNo: number; dueOn: IsoDate }>`
          SELECT wo_no AS "woNo", due_on::text AS "dueOn" FROM works_orders
          WHERE wo_no = ANY (${woNos}::int[])
        `;
        return new Map(rows.map((r) => [r.woNo, r.dueOn]));
      });

      const previewReplan = Effect.fn("WorksOrderRepo.previewReplan")(function* (
        input: ReplanWorksOrderInput,
      ) {
        return yield* Effect.gen(function* () {
          const planned = yield* replanDays(input);
          const due = yield* dueOnOf([input.woNo]);
          return planned
            .filter(({ step, day }) => day !== step.plannedOn)
            .map(
              ({ step, day }) =>
                new PlanShift({
                  operationId: step.id,
                  woNo: input.woNo,
                  seq: step.seq,
                  machineCode: step.machineCode,
                  from: step.plannedOn as IsoDate | null,
                  fromPosition: placeOf(step),
                  to: day,
                  jobDueOn: due.get(input.woNo)!,
                  asked: true,
                }),
            );
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
      });

      /**
       * Saves where steps are on the plan, and the machine of those that changed it. Speeds go
       * as text: whole and part numbers do not mix in one array parameter.
       */
      const savePlan = (
        steps: ReadonlyArray<
          Pick<
            PlanStep,
            | "id"
            | "plannedOn"
            | "sequenceOnDay"
            | "dateLocked"
            | "machineCode"
            | "operationCode"
            | "standards"
          >
        >,
      ) =>
        steps.length === 0
          ? Effect.void
          : sql`
              UPDATE job_operations o
              SET planned_on = x.planned_on, sequence_on_day = x.place, date_locked = x.locked,
                  machine_code = CASE WHEN x.moved THEN x.machine ELSE o.machine_code END,
                  operation_code = CASE WHEN x.moved THEN x.operation ELSE o.operation_code END,
                  setup_minutes = CASE WHEN x.moved THEN x.setup ELSE o.setup_minutes END,
                  run_speed = CASE WHEN x.moved THEN x.speed ELSE o.run_speed END,
                  operators = CASE WHEN x.moved THEN x.crew ELSE o.operators END
              FROM unnest(${steps.map((s) => s.id)}::int[],
                          ${steps.map((s) => s.plannedOn)}::date[],
                          ${steps.map((s) => s.sequenceOnDay)}::int[],
                          ${steps.map((s) => s.dateLocked)}::boolean[],
                          ${steps.map((s) => s.standards !== undefined)}::boolean[],
                          ${steps.map((s) => s.machineCode)}::text[],
                          ${steps.map((s) => s.operationCode)}::text[],
                          ${steps.map((s) => s.standards?.setupMinutes ?? null)}::int[],
                          ${steps.map((s) => s.standards?.runSpeed.toString() ?? null)}::text[]::numeric[],
                          ${steps.map((s) => s.standards?.operators ?? null)}::int[])
                AS x(id, planned_on, place, locked, moved, machine, operation, setup, speed, crew)
              WHERE o.id = x.id
            `;

      /**
       * Refuses moves of steps the saved plan no longer has where the what-if found them. `now`:
       * the plan's steps, locked and not yet moved, in id order.
       */
      const refuseMovedMeanwhile = Effect.fnUntraced(function* (
        moves: ReadonlyArray<PlanMove>,
        now: ReadonlyArray<PlanStep>,
      ) {
        const was = new Map(
          moves.flatMap((m) => (m.was === undefined ? [] : [[m.operationId, m.was] as const])),
        );
        const moved = now.filter((o) => movedSince(was.get(o.id), o));
        if (moved.length > 0) return yield* movedMeanwhile(moved);
      });

      /**
       * The plan with `moves` made on it one after another, each checked as it is made; the
       * caller saves it, in the same transaction. Everything the moves need is read once, and
       * every step they can touch is locked before any is made (`LOCK_STEPS`). With
       * `refuseMovedMeanwhile`, a step no longer where its move's `was` had it refuses them all.
       */
      const makeMoves = Effect.fn("WorksOrderRepo.makeMoves")(function* (
        moves: ReadonlyArray<PlanMove>,
        options: { readonly refuseMovedMeanwhile?: boolean } = {},
      ) {
        // An id past the column's range is no step, and would not go in an integer array.
        const ids = [...new Set(moves.map((m) => m.operationId))].filter((id) => id <= MAX_ID);
        const jobRows = yield* sql`
          SELECT w.wo_no AS "woNo", w.status FROM works_orders w
          WHERE w.wo_no IN (SELECT o.wo_no FROM job_operations o WHERE o.id = ANY (${ids}::int[]))
          ORDER BY w.wo_no
          FOR NO KEY UPDATE
        `.pipe(Effect.flatMap(decodeMoveJobs));
        const jobStatus = new Map(jobRows.map((j) => [j.woNo, j.status]));
        const jobNos = [...jobStatus.keys()];
        const asked = [
          ...new Set(moves.flatMap((m) => (m.machineCode === undefined ? [] : [m.machineCode]))),
        ];
        const [facts] = yield* sql<Record<string, unknown>>`
          SELECT ${sql.literal(MOVE_FACTS)}
          FROM (SELECT ${ids}::int[] AS ids, ${jobNos}::int[] AS jobs, ${asked}::text[] AS codes) ask
        `;
        const moved = new Map((yield* decodeMovedSteps(facts!.steps)).map((s) => [s.id, s]));
        const machines = new Map(
          (yield* decodeMoveMachines(facts!.machines)).map((m) => [m.code, m]),
        );
        const alternates = yield* decodeMoveAlternates(facts!.alternates);
        const timers = yield* decodeMoveTimers(facts!.timers);
        const sheets = new Map((yield* decodeMoveSheets(facts!.sheets)).map((s) => [s.woNo, s]));

        const from = moves.reduce<IsoDate | null>(
          (min, m) =>
            m.plannedOn !== null && (min === null || m.plannedOn < min) ? m.plannedOn : min,
          null,
        );
        const view =
          from === null ? NO_CALENDAR : yield* calendar.view([...machines.keys()], from, FAR_AHEAD);

        // The days the moves go to, each on the resource of the machine the step is on by then.
        const machineOf = new Map([...moved.values()].map((s) => [s.id, s.machineCode]));
        const days = new Map<string, { readonly day: IsoDate; readonly resource: string }>();
        for (const m of moves) {
          const machine = machines.get(m.machineCode ?? machineOf.get(m.operationId) ?? "");
          if (m.plannedOn === null || machine === undefined) continue;
          machineOf.set(m.operationId, machine.code);
          const day = plannableDay(view, machine.code, m.plannedOn);
          days.set(`${day} ${machine.resourceCode}`, { day, resource: machine.resourceCode });
        }
        const targets = [...days.values()];
        const steps = yield* sql`
          SELECT ${sql.literal(PLAN_STEP_COLUMNS)}
          FROM job_operations o JOIN works_orders j ON j.wo_no = o.wo_no
          WHERE o.id IN (
            SELECT s.id FROM job_operations s
            WHERE s.wo_no = ANY (${jobNos}::int[])
              AND (s.completed_at IS NULL OR s.id = ANY (${ids}::int[]))
            UNION
            SELECT s.id
            FROM unnest(${targets.map((t) => t.day)}::date[],
                        ${targets.map((t) => t.resource)}::text[]) AS t(day, resource)
            JOIN machines m ON coalesce(m.planning_resource_code, m.code) = t.resource
            JOIN job_operations s ON s.machine_code = m.code AND s.planned_on = t.day
            JOIN works_orders w ON w.wo_no = s.wo_no
            WHERE s.completed_at IS NULL AND w.status NOT IN ('complete', 'cancelled'))
          ORDER BY o.id
          ${sql.literal(LOCK_STEPS)}
        `.pipe(Effect.flatMap(decodePlanSteps));
        if (options.refuseMovedMeanwhile) yield* refuseMovedMeanwhile(moves, steps);
        const board = planBoard(steps, view);

        for (const m of moves) {
          const op = board.step(m.operationId);
          const fact = moved.get(m.operationId);
          if (!op || !fact) {
            return yield* new NotFound({ entity: "JobOperation", key: String(m.operationId) });
          }
          yield* requireOpen({ woNo: op.woNo, status: jobStatus.get(op.woNo)! });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          if (m.plannedOn === null) {
            board.clear(op.id);
            continue;
          }
          yield* requireInHouse(fact);
          let machine: NewMachine | undefined;
          if (m.machineCode !== undefined && m.machineCode !== op.machineCode) {
            if (fact.bookingCount > 0) {
              return yield* opState(op.id, "an operation with bookings cannot change machine");
            }
            const running = timers.find((t) => t.operationId === op.id);
            if (running) return yield* timerIsRunning(op.woNo, running);
            const target = machines.get(m.machineCode);
            if (!target) {
              return yield* new ValidationFailed({ message: `unknown machine ${m.machineCode}` });
            }
            if (!target.active) {
              return yield* new ValidationFailed({ message: `${target.code} is not in use` });
            }
            const sameResource = target.resourceCode === op.resourceCode;
            const sameOperation =
              op.operationCode !== null && target.operationCode === op.operationCode;
            // A machine kept as an alternate (WIPm002a) can take the step too.
            const kept = alternates.some(
              (a) => a.machineCode === op.machineCode && a.alternateCode === target.code,
            );
            if (!sameResource && !sameOperation && !kept) {
              return yield* new ValidationFailed({
                message: `${target.code} does not do the work of ${op.machineCode}. To run the step on it anyway, open the job and press Change machine`,
              });
            }
            if (target.outsideProcess) {
              return yield* new ValidationFailed({
                message: `${target.code} runs ${target.operationCode} operations, which a supplier does; send the step out from the job`,
              });
            }
            machine = {
              machineCode: target.code,
              resourceCode: target.resourceCode,
              operationCode: target.operationCode,
              standards: {
                setupMinutes: target.setupMinutes,
                runSpeed: target.runSpeed,
                operators: standardCrew(target, sheetSize(sheets.get(op.woNo))),
              },
            };
          }
          board.place(op.id, {
            day: plannableDay(view, machine?.machineCode ?? op.machineCode, m.plannedOn),
            ...(m.position !== undefined ? { position: m.position } : {}),
            ...(machine !== undefined ? { machine } : {}),
            ...(m.bringLater ? { bringLater: true } : {}),
          });
        }
        return board;
      });

      const move = Effect.fn("WorksOrderRepo.move")(function* (input: MoveOperationInput) {
        const woNo = yield* Effect.gen(function* () {
          const board = yield* makeMoves([input], { refuseMovedMeanwhile: true });
          yield* savePlan(board.outcome());
          return board.step(input.operationId)!.woNo;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* operationsOf(woNo);
      });

      const unplan = Effect.fn("WorksOrderRepo.unplan")(function* (id: number, was?: PlannedAt) {
        const woNo = yield* Effect.gen(function* () {
          const op = yield* lockOperation(id);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          if (op.plannedOn !== null) yield* refuseMoved(was, op);
          yield* sql`
            UPDATE job_operations SET planned_on = NULL, sequence_on_day = NULL, date_locked = false
            WHERE id = ${op.id}
          `;
          return op.woNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* operationsOf(woNo);
      });

      const unplanned = Effect.fn("WorksOrderRepo.unplanned")(function* () {
        return yield* sql`
          SELECT o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.planned_qty::float8 AS "plannedQty",
                 o.booked_qty::float8 AS "bookedQty",
                 ${sql.literal(REMAINING_QTY)} AS "remainingQty",
                 ${sql.literal(ESTIMATED_HOURS)} AS "estimatedHours",
                 o.run_speed::float8 AS "runSpeed",
                 w.job_sheet_printed_at IS NOT NULL AS "jobSheetPrinted",
                 ${sql.literal(BOARD_JOB_COLUMNS)},
                 ${sql.literal(CUSTOMER_ON_STOP)} AS "customerOnStop",
                 ${sql.literal(JOB_BOARD_JSON)} AS board
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          ${sql.literal(PREVIOUS_OPERATION_JOIN)}
          WHERE o.planned_on IS NULL AND o.completed_at IS NULL
            AND ${sql.literal(ON_PLAN)} AND ${sql.literal(IN_HOUSE)}
          ORDER BY w.due_on, o.wo_no, o.seq
        `.pipe(Effect.flatMap(decodeUnplanned), Effect.orDie);
      });

      /** Planned operations as the schedule lists them, by machine, day and run order. */
      const scheduledRows = (where: ReadonlyArray<ReturnType<typeof sql.literal>>) =>
        sql`
          SELECT o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.planned_on::text AS "plannedOn",
                 o.sequence_on_day AS "sequenceOnDay", o.date_locked AS "dateLocked",
                 o.planned_qty::float8 AS "plannedQty", o.booked_qty::float8 AS "bookedQty",
                 ${sql.literal(REMAINING_QTY)} AS "remainingQty",
                 ${sql.literal(ESTIMATED_HOURS)} AS "estimatedHours",
                 ${sql.literal(WHOLE_HOURS)} AS "wholeHours",
                 o.run_speed::float8 AS "runSpeed",
                 o.completed_at AS "completedAt", o.planned_on > w.due_on AS late,
                 ${sql.literal(BOARD_JOB_COLUMNS)},
                 ${sql.literal(CUSTOMER_ON_STOP)} AS "customerOnStop",
                 coalesce(v.customer_ref, '') AS "customerRef",
                 ${sql.literal(JOB_BOARD_JSON)} AS board, ${sql.literal(ROUTE_TEXT)} AS route
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          ${sql.literal(PREVIOUS_OPERATION_JOIN)}
          WHERE ${sql.and(where)}
          ORDER BY o.machine_code, o.planned_on, o.sequence_on_day NULLS LAST, o.wo_no, o.seq
        `.pipe(Effect.orDie);

      const schedule = Effect.fn("WorksOrderRepo.schedule")(function* (
        input: MachineScheduleInput,
      ) {
        const span = daysBetween(input.from, input.to);
        if (span < 0)
          return yield* new ValidationFailed({ message: "The first date is after the last date" });
        if (span > MAX_SCHEDULE_DAYS) {
          return yield* new ValidationFailed({
            message: `a schedule covers at most ${MAX_SCHEDULE_DAYS} days`,
          });
        }
        if (input.machineCode !== undefined) {
          const found =
            yield* sql`SELECT code FROM machines WHERE code = ${input.machineCode}`.pipe(
              Effect.flatMap(decodeCodes),
              Effect.orDie,
            );
          if (found.length === 0) {
            return yield* new ValidationFailed({ message: `unknown machine ${input.machineCode}` });
          }
        }
        const where = [
          sql`o.planned_on BETWEEN ${input.from}::date AND ${input.to}::date`,
          sql`w.status <> 'cancelled'`,
          sql.literal(IN_HOUSE),
        ];
        if (!input.includeComplete) {
          const toDo = sql`(o.completed_at IS NULL AND ${sql.literal(ON_PLAN)})`;
          where.push(
            input.doneFrom === undefined
              ? toDo
              : sql`(${toDo} OR (o.completed_at IS NOT NULL
                                 AND o.planned_on >= ${input.doneFrom}::date))`,
          );
        }
        if (input.machineCode !== undefined) where.push(sql`o.machine_code = ${input.machineCode}`);
        const operationsQuery = scheduledRows(where);
        const machinesQuery =
          input.machineCode !== undefined
            ? Effect.succeed([input.machineCode])
            : sql`
                SELECT code FROM machines
                WHERE active
                   OR code IN (SELECT machine_code FROM job_operations
                               WHERE planned_on BETWEEN ${input.from}::date AND ${input.to}::date)
                ORDER BY code
              `.pipe(
                Effect.flatMap(decodeCodes),
                Effect.map((rows) => rows.map((r) => r.code)),
                Effect.orDie,
              );
        // Independent reads: run them side by side rather than one round trip after another.
        // The machines' calendars need only the machines, not the operations.
        const [operations, [machines, calendars]] = yield* Effect.all(
          [
            operationsQuery,
            Effect.flatMap(machinesQuery, (machines) =>
              Effect.map(
                calendar.daysByMachine(machines, input.from, input.to),
                (calendars) => [machines, calendars] as const,
              ),
            ),
          ],
          { concurrency: "unbounded" },
        );
        const loads = yield* Schema.decodeUnknownEffect(Schema.Array(ScheduleOpRow))(
          operations,
        ).pipe(Effect.orDie);

        const loadsByDay = new Map<string, Array<(typeof loads)[number]>>();
        for (const o of loads) {
          const key = `${o.machineCode} ${o.plannedOn}`;
          const list = loadsByDay.get(key);
          if (list === undefined) loadsByDay.set(key, [o]);
          else list.push(o);
        }
        const days = [];
        for (const machineCode of machines) {
          for (const { day, hours, catchUp } of calendars.get(machineCode) ?? []) {
            const onDay = loadsByDay.get(`${machineCode} ${day}`) ?? [];
            days.push({
              machineCode,
              day,
              operationCount: onDay.filter((o) => o.completedAt === null).length,
              plannedHours: onDay.reduce((sum, o) => sum + o.estimatedHours, 0),
              capacityHours: hours,
              catchUp,
            });
          }
        }
        return yield* decodeSchedule({
          from: input.from,
          to: input.to,
          operations,
          days,
        }).pipe(Effect.orDie);
      });

      /**
       * OrderlineBOX's What If: the moves are made in a transaction, the schedule and the drawer
       * read inside it, and the transaction rolled back, so the hours, loads and pushed dates are
       * exactly what saving would give.
       */
      const whatIf = Effect.fn("WorksOrderRepo.whatIf")(function* (input: PlanWhatIfInput) {
        return yield* Effect.gen(function* () {
          if (input.moves.length > 0) yield* savePlan((yield* makeMoves(input.moves)).outcome());
          const [planned, drawer] = yield* Effect.all([
            schedule({
              from: input.from,
              to: input.to,
              ...(input.doneFrom === undefined ? {} : { doneFrom: input.doneFrom }),
            }),
            unplanned(),
          ]);
          return yield* Effect.fail(
            new WhatIfDone(new PlanWhatIf({ schedule: planned, unplanned: drawer })),
          );
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
          Effect.catchTag("WhatIfDone", (done) => Effect.succeed(done.result)),
        );
      });

      const previewMoves = Effect.fn("WorksOrderRepo.previewMoves")(function* (
        input: PreviewPlanMovesInput,
      ) {
        return yield* Effect.gen(function* () {
          const asked = new Set(input.moves.map((m) => m.operationId));
          const shifted = (yield* makeMoves(input.moves)).shifted();
          const due = yield* dueOnOf([...new Set(shifted.map(({ step }) => step.woNo))]);
          return shifted
            .map(
              ({ step, was }) =>
                new PlanShift({
                  operationId: step.id,
                  woNo: step.woNo,
                  seq: step.seq,
                  machineCode: step.machineCode,
                  from: was.plannedOn as IsoDate | null,
                  fromPosition: placeOf(was),
                  to: step.plannedOn as IsoDate | null,
                  jobDueOn: due.get(step.woNo)!,
                  asked: asked.has(step.id),
                }),
            )
            .sort((a, b) => a.woNo - b.woNo || a.seq - b.seq);
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
      });

      /** What `undoPlanMoves` needs to put `after`, not saved yet, back as the steps are now. */
      const undoOf = Effect.fnUntraced(function* (after: ReadonlyArray<PlanStep>) {
        const ends = new Map(after.map((s) => [s.id, s]));
        const rows = yield* sql`
          SELECT o.id, o.planned_on::text AS "plannedOn", o.machine_code AS "machineCode",
                 o.sequence_on_day AS "sequenceOnDay", o.date_locked AS "dateLocked",
                 o.operation_code AS "operationCode", o.setup_minutes AS "setupMinutes",
                 o.run_speed::float8 AS "runSpeed", o.operators
          FROM job_operations o WHERE o.id = ANY (${[...ends.keys()]}::int[]) ORDER BY o.id
        `.pipe(Effect.flatMap(decodeUndoRows));
        return rows.map(({ id, ...before }): PlanUndoStep => {
          const { plannedOn, machineCode } = ends.get(id)!;
          return {
            operationId: id,
            now: { plannedOn: plannedOn as IsoDate | null, machineCode },
            before,
          };
        });
      });

      const applyMoves = Effect.fn("WorksOrderRepo.applyMoves")(function* (
        input: ApplyPlanMovesInput,
      ) {
        return yield* Effect.gen(function* () {
          const board = yield* makeMoves(input.moves, { refuseMovedMeanwhile: true });
          const undo = yield* undoOf(board.outcome());
          for (const set of board.changes()) yield* savePlan(set);
          return { moved: input.moves.length, undo };
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
      });

      const undoMoves = Effect.fn("WorksOrderRepo.undoMoves")(function* (
        input: UndoPlanMovesInput,
      ) {
        yield* Effect.gen(function* () {
          const ids = [...new Set(input.steps.map((s) => s.operationId))].filter(
            (id) => id <= MAX_ID,
          );
          // Jobs, then steps, each in order: as every move locks them.
          const jobs = yield* sql`
            SELECT w.wo_no AS "woNo", w.status FROM works_orders w
            WHERE w.wo_no IN (SELECT o.wo_no FROM job_operations o WHERE o.id = ANY (${ids}::int[]))
            ORDER BY w.wo_no
            FOR NO KEY UPDATE
          `.pipe(Effect.flatMap(decodeMoveJobs));
          const status = new Map(jobs.map((j) => [j.woNo, j.status]));
          const now = yield* sql`
            SELECT ${sql.literal(PLAN_STEP_COLUMNS)},
                   EXISTS (SELECT 1 FROM production_bookings b WHERE b.job_operation_id = o.id)
                     AS booked
            FROM job_operations o JOIN works_orders j ON j.wo_no = o.wo_no
            WHERE o.id = ANY (${ids}::int[])
            ORDER BY o.id
            ${sql.literal(LOCK_STEPS)}
          `.pipe(Effect.flatMap(decodeUndoSteps));
          const byId = new Map(now.map((s) => [s.id, s]));
          const moved = [];
          for (const step of input.steps) {
            const op = byId.get(step.operationId);
            if (!op) {
              return yield* new NotFound({ entity: "JobOperation", key: String(step.operationId) });
            }
            yield* requireOpen({ woNo: op.woNo, status: status.get(op.woNo)! });
            if (op.complete) return yield* opState(op.id, `job ${op.woNo}'s step is done since`);
            yield* requireInHouse(op);
            if (movedSince(step.now, op)) moved.push(op);
            else if (step.before.machineCode !== op.machineCode && op.booked) {
              return yield* opState(op.id, `job ${op.woNo} has been worked on since`);
            }
          }
          if (moved.length > 0) return yield* movedMeanwhile(moved);
          yield* savePlan(
            input.steps.map(({ operationId, before }) => ({
              ...before,
              id: operationId,
              standards: before,
            })),
          );
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return input.steps.length;
      });

      const planHours = Effect.fn("WorksOrderRepo.planHours")(function* (input: PlanHoursInput) {
        const span = daysBetween(input.from, input.to);
        if (span < 0) {
          return yield* new ValidationFailed({ message: "The first date is after the last date" });
        }
        if (span > 31) return yield* new ValidationFailed({ message: "at most 31 days at once" });
        return yield* sql`
          WITH planned AS (
            SELECT coalesce(m.planning_resource_code, m.code) AS code, o.planned_on AS day,
                   count(*) AS steps, count(o.completed_at) AS done,
                   sum(${sql.literal(WHOLE_HOURS)}) AS hours
            FROM job_operations o
            JOIN works_orders w ON w.wo_no = o.wo_no
            JOIN machines m ON m.code = o.machine_code
            WHERE o.planned_on BETWEEN ${input.from}::date AND ${input.to}::date
              AND w.status <> 'cancelled' AND ${sql.literal(IN_HOUSE)}
              AND (o.completed_at IS NOT NULL OR ${sql.literal(ON_PLAN)})
            GROUP BY 1, 2
          ), booked AS (
            SELECT coalesce(m.planning_resource_code, m.code) AS code,
                   (b.booked_at AT TIME ZONE ${sql.literal(`'${BUSINESS_TIME_ZONE}'`)})::date AS day,
                   sum(${sql.literal(BOOKED_HOURS)}) AS hours, sum(b.down_hours) AS down
            FROM production_bookings b
            JOIN job_operations o ON o.id = b.job_operation_id
            JOIN machines m ON m.code = o.machine_code
            WHERE (b.booked_at AT TIME ZONE ${sql.literal(`'${BUSINESS_TIME_ZONE}'`)})::date
                  BETWEEN ${input.from}::date AND ${input.to}::date
            GROUP BY 1, 2
          )
          SELECT coalesce(p.code, k.code) AS "machineCode", coalesce(p.day, k.day)::text AS day,
                 coalesce(p.steps, 0)::int AS steps, coalesce(p.done, 0)::int AS "doneSteps",
                 coalesce(p.hours, 0)::float8 AS "plannedHours",
                 coalesce(k.hours, 0)::float8 AS "bookedHours",
                 coalesce(k.down, 0)::float8 AS "downHours"
          FROM planned p FULL JOIN booked k ON k.code = p.code AND k.day = p.day
          ORDER BY 1, 2
        `.pipe(Effect.flatMap(decodePlanHours), Effect.orDie);
      });

      /** In-house steps of open jobs still to do, planned before a day. */
      const arrearsWhere = (before: IsoDate) => [
        sql`o.planned_on < ${before}::date`,
        sql`o.completed_at IS NULL`,
        sql.literal(ON_PLAN),
        sql.literal(IN_HOUSE),
      ];

      const arrears = Effect.fn("WorksOrderRepo.arrears")(function* (input: PlanArrearsInput) {
        const rows = yield* scheduledRows(arrearsWhere(input.before));
        const decoded = yield* decodeScheduled(rows).pipe(Effect.orDie);
        // Oldest first, then by job and step, whatever the machine.
        return [...decoded].sort(
          (x, y) => x.plannedOn.localeCompare(y.plannedOn) || x.woNo - y.woNo || x.seq - y.seq,
        );
      });

      /**
       * PCKt020c's Update: every listed operation (or the ones picked) goes to one day, kept on
       * a machine that works then, else its next normal working day; each job's later steps are
       * pushed after it. Late ones go last in the day's run order.
       */
      const rescheduleArrears = Effect.fn("WorksOrderRepo.rescheduleArrears")(function* (
        input: RescheduleArrearsInput,
      ) {
        if (input.to < input.before) {
          return yield* new ValidationFailed({
            message: "move the arrears to the plan date or later",
          });
        }
        const moved = yield* Effect.gen(function* () {
          const where = arrearsWhere(input.before);
          if (input.operationIds !== undefined)
            where.push(sql`o.id IN ${sql.in(input.operationIds)}`);
          // Locked with their jobs' later steps, as moves on the board are, and put in run order
          // once locked.
          const steps = yield* sql`
            WITH late AS (
              SELECT o.id, o.wo_no, o.seq
              FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
              WHERE ${sql.and(where)}
            ), locked AS (
              SELECT ${sql.literal(PLAN_STEP_COLUMNS)}, o.id IN (SELECT id FROM late) AS late
              FROM job_operations o JOIN works_orders j ON j.wo_no = o.wo_no
              WHERE o.completed_at IS NULL
                AND EXISTS (SELECT 1 FROM late l WHERE l.wo_no = o.wo_no AND l.seq <= o.seq)
              ORDER BY o.id
              ${sql.literal(LOCK_STEPS)}
            )
            SELECT * FROM locked ORDER BY "plannedOn", "sequenceOnDay" NULLS LAST, "woNo", seq
          `.pipe(Effect.flatMap(decodeArrearsSteps));
          const rows = steps.filter(
            (s) => s.late && s.plannedOn !== null && s.plannedOn < input.before,
          );
          if (rows.length === 0) return { ids: [], undo: [] };
          const view = yield* calendar.view(
            [...new Set(steps.map((s) => s.machineCode))],
            input.to,
            FAR_AHEAD,
          );
          const board = planBoard(steps, view);
          for (const op of rows) {
            board.reschedule(op.id, plannableDay(view, op.machineCode, input.to));
          }
          const undo = yield* undoOf(board.outcome());
          for (const set of board.changes()) yield* savePlan(set);
          return { ids: rows.map((r) => r.id), undo };
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        if (moved.ids.length === 0) return { moved: [], undo: [] };
        const rows = yield* scheduledRows([sql`o.id IN ${sql.in(moved.ids)}`]);
        return { moved: yield* decodeScheduled(rows).pipe(Effect.orDie), undo: moved.undo };
      });

      const machineJobs = Effect.fn("WorksOrderRepo.machineJobs")(function* (
        input: MachineJobsInput,
      ) {
        const found = yield* sql`SELECT code FROM machines WHERE code = ${input.machineCode}`.pipe(
          Effect.flatMap(decodeCodes),
          Effect.orDie,
        );
        if (found.length === 0) {
          return yield* new NotFound({ entity: "Machine", key: input.machineCode });
        }
        // Not ticked and not fully booked, planned on or before the day: arrears stay on it.
        return yield* sql`
          SELECT o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.planned_on::text AS "plannedOn",
                 o.sequence_on_day AS "sequenceOnDay", w.due_on::text AS "jobDueOn",
                 w.status AS "jobStatus", w.job_sheet_printed_at IS NOT NULL AS "jobSheetPrinted",
                 l.order_no AS "orderNo", l.line_no AS "lineNo",
                 c.code AS "customerCode", c.name AS "customerName",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 coalesce(v.customer_ref, '') AS "customerRef", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description,
                 coalesce(l.quantity, w.quantity)::float8 AS "orderQty",
                 o.planned_qty::float8 AS "plannedQty",
                 ${sql.literal(LOADED_QTY)} AS "loadedQty",
                 o.booked_qty::float8 AS "bookedQty",
                 ${sql.literal(REMAINING_QTY)} AS "remainingQty",
                 ${sql.literal(BOOKABLE)} AS bookable,
                 ${sql.literal(ESTIMATED_HOURS)} AS "estimatedHours",
                 o.run_speed::float8 AS "runSpeed",
                 ${sql.literal(JOB_STEP_JSON)} AS step, ${sql.literal(JOB_SAMPLE_JSON)} AS sample,
                 ${sql.literal(JOB_HOLD_JSON)} AS hold,
                 ${sql.literal(JOB_CAD_READY_JSON)} AS "cadReady", ${sql.literal(JOB_RUSH)} AS rush,
                 ${sql.literal(JOB_RAISED_ON)} AS "raisedOn"
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          WHERE o.machine_code = ${input.machineCode}
            AND o.planned_on <= ${input.through}::date
            AND o.completed_at IS NULL AND o.booked_qty < o.planned_qty
            AND w.status IN ('open', 'in_progress') AND ${sql.literal(IN_HOUSE)}
          ORDER BY o.planned_on, o.sequence_on_day NULLS LAST, o.wo_no, o.seq
        `.pipe(Effect.flatMap(decodeMachineJobs), Effect.orDie);
      });

      /**
       * Why completing job `woNo` by hand needs a reason: its spec names a board that was never
       * issued, or nothing was booked on it (no production, no outwork back, no finished
       * stock booked or held for it). A job brought over from OrderlineBOX had its work done
       * there.
       */
      const completionProblems = Effect.fn("WorksOrderRepo.completionProblems")(function* (
        woNo: number,
      ) {
        const [row] = yield* sql`
          SELECT (${sql.literal(NEEDS_BOARD)} AND ${sql.literal(BOARD_ISSUED)} <= 0)
                   AS "boardMissing",
                 ${sql.literal(NOTHING_BOOKED)} AS "nothingBooked"
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeCompletionChecks), Effect.orDie);
        return row ?? { boardMissing: false, nothingBooked: false };
      });

      const completeOperation = Effect.fn("WorksOrderRepo.completeOperation")(function* (
        input: CompleteOperationInput,
      ) {
        yield* Effect.gen(function* () {
          const op = yield* lockOperation(input.operationId);
          if (op.jobStatus === "cancelled") {
            yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          }
          if (input.complete ?? true) {
            if (op.isKit && !op.outside && op.jobStatus !== "complete") {
              // Assembling books the steps as a crew and puts the kits in stock.
              return yield* opState(op.id, "a kit job's steps are completed with assembleKits");
            }
            yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
            const completesJob = op.last && !op.isKit && op.jobStatus !== "complete";
            if (completesJob) {
              // Nothing can be made before the board is issued; a job completed without it
              // cannot take it after, so that takes a reason on the job's Complete.
              const { boardMissing } = yield* completionProblems(op.woNo);
              if (boardMissing) {
                return yield* opState(
                  op.id,
                  "the job's board has not been issued: issue it, or complete the job and say why",
                );
              }
            }
            yield* sql`
              UPDATE job_operations SET completed_at = coalesce(completed_at, now())
              WHERE id = ${op.id}
            `;
            // Ticking the last operation complete completes the job, as booking it complete
            // does (questionnaire P8): every operation ticked, the order line left to staff.
            // A kit job is complete once its kits are in stock.
            if (op.last && !op.isKit) {
              yield* completeJob(sql, op.woNo);
              yield* freeOvers(sql, ledger, {
                of: { woNo: op.woNo },
                reference: `WO ${op.woNo}: made over the order`,
              });
            }
          } else {
            if (op.jobStatus === "complete") {
              return yield* opState(op.id, "the job is complete: reopen it first");
            }
            yield* sql`UPDATE job_operations SET completed_at = NULL WHERE id = ${op.id}`;
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(operation(input.operationId));
      });

      /**
       * Completes the job. Stock on an order's job beyond what its line still has to despatch
       * (call-offs included) is left over: it goes to waste or to free stock, and a line with
       * nothing left to despatch closes (go-live questionnaire P11). A line still owed stock
       * stays open and keeps it.
       */
      const complete = Effect.fn("WorksOrderRepo.complete")(function* (
        input: CompleteWorksOrderInput,
      ) {
        const woNo = input.woNo;
        yield* Effect.gen(function* () {
          // The order line first, as a despatch or an amendment locks it before the rest.
          const [line] = yield* sql`
            SELECT l.status, ${sql.literal(LINE_OUTSTANDING)}::float8 AS outstanding,
                   l.status = 'complete' AND l.despatched_qty < l.quantity AS short
            FROM sales_order_lines l
            WHERE l.id = (SELECT sales_order_line_id FROM works_orders WHERE wo_no = ${woNo})
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeOrderLineLocks));
          const job = yield* lockJob(woNo);
          if (job.status === "cancelled") yield* requireOpen(job);
          yield* requireNoTimer(sql, { woNo });
          // A job completed before its board is issued, or with nothing booked, is usually a
          // slip: ask why. Closing out a complete job asks nothing.
          const problems: Array<string> = [];
          if (job.status !== "complete") {
            const check = yield* completionProblems(woNo);
            if (check.boardMissing) problems.push("its board has not been issued");
            if (check.nothingBooked) problems.push("nothing has been booked on it");
          }
          // Goods of an order that shipped in full came from somewhere else, and of one closed short
          // are no longer wanted: that is the reason.
          const shippedInFull =
            line !== undefined && line.status !== "cancelled" && line.outstanding <= 0;
          const reason =
            input.reason?.trim() ||
            (!shippedInFull
              ? ""
              : line.short
                ? "Its order line was closed short"
                : "Its order shipped in full");
          if (problems.length > 0 && reason === "") {
            return yield* new ValidationFailed({
              message: `job ${woNo} cannot be completed yet: ${problems.join(" and ")}. Give a reason to complete it anyway`,
            });
          }
          // A stock job's stock is what it was for: it stays.
          const onHand =
            job.salesOrderLineId === null
              ? []
              : yield* sql`
                  SELECT pl.id, pl.part_id AS "partId", pl.quantity::float8 AS quantity,
                         pl.unit_cost::float8 AS "unitCost", pl.location_code AS "locationCode",
                         pl.pallet_type_code AS "palletTypeCode"
                  FROM pallets pl JOIN works_orders w ON w.wo_no = ${woNo}
                  WHERE ${sql.literal(ON_HAND_WHERE)}
                  ORDER BY pl.created_at DESC, pl.id DESC
                  FOR UPDATE OF pl
                `.pipe(Effect.flatMap(decodeOnHand));
          // What the order line still needs stays on the pallets; the rest is left over. It
          // comes off the newest pallets, as despatches take the oldest first.
          let leftover =
            onHand.reduce((sum, p) => sum + cents(p.quantity), 0) - cents(line?.outstanding ?? 0);
          if (leftover > 0) {
            if (input.leftover === undefined) {
              return yield* new ValidationFailed({
                message: `job ${woNo} has ${leftover / 100} on hand that its order does not need: say whether it goes to waste or to stock`,
              });
            }
            const createdBy = yield* actorId;
            for (const pallet of onHand) {
              if (leftover <= 0) break;
              const quantity = Math.min(leftover, cents(pallet.quantity)) / 100;
              leftover -= cents(quantity);
              let palletId = pallet.id;
              if (input.leftover === "waste") {
                yield* ledger.take({
                  type: "adjustment",
                  palletId,
                  quantity,
                  reference: `WO ${woNo} leftover`,
                  reasonText: "Leftover written off to waste, cost charged to the order",
                });
              } else if (quantity === pallet.quantity) {
                yield* ledger.allocate(palletId, null, `WO ${woNo} leftover to stock`);
              } else {
                // Split off the surplus; the rest of the pallet stays with the order.
                const reference = `WO ${woNo} leftover to stock`;
                yield* ledger.take({ type: "transfer_out", palletId, quantity, reference });
                palletId = yield* ledger.receive({
                  type: "transfer_in",
                  partId: pallet.partId,
                  quantity,
                  unitCost: pallet.unitCost,
                  locationCode: pallet.locationCode,
                  palletTypeCode: pallet.palletTypeCode,
                  reference,
                });
              }
              yield* sql`
                INSERT INTO job_leftovers ${sql.insert({
                  wo_no: woNo,
                  pallet_id: palletId,
                  part_id: pallet.partId,
                  quantity,
                  unit_cost: pallet.unitCost,
                  disposition: input.leftover,
                  created_by: createdBy,
                })}
              `;
            }
          }
          if (line?.status === "open" && line.outstanding <= 0) {
            // Nothing left to despatch: close the order line, then the order.
            yield* sql`
              UPDATE sales_order_lines SET status = 'complete'
              WHERE id = ${job.salesOrderLineId} AND status = 'open'
            `;
            yield* sql`
              UPDATE sales_orders so SET status = 'complete', updated_at = now()
              WHERE so.order_no = (SELECT order_no FROM sales_order_lines
                                   WHERE id = ${job.salesOrderLineId})
                AND so.status = 'open'
                AND NOT EXISTS (SELECT 1 FROM sales_order_lines l
                                WHERE l.order_no = so.order_no AND l.status = 'open')
            `;
          }
          yield* freeHeldComponents(sql, ledger, woNo);
          // Board left over goes back to free stock, for another job.
          const heldBoard = yield* sql`
            SELECT id FROM pallets
            WHERE id IN (SELECT pl.id FROM works_orders w CROSS JOIN LATERAL ${sql.literal(HELD_BOARD)} pl
                         WHERE w.wo_no = ${woNo})
            ORDER BY id
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeIds));
          for (const pallet of heldBoard) {
            yield* ledger.allocate(pallet.id, null, `WO ${woNo} board not used`).pipe(Effect.orDie);
          }
          if (job.status === "complete") {
            // Closed out by hand: a correction no longer reopens it.
            yield* sql`UPDATE works_orders SET auto_completed = false WHERE wo_no = ${woNo}`;
            return;
          }
          yield* sql`
            UPDATE works_orders
            SET status = 'complete', completed_at = now(), auto_completed = false,
                completion_reason = ${problems.length > 0 ? reason : ""}
            WHERE wo_no = ${woNo}
          `;
          yield* sql`
            UPDATE job_operations SET completed_at = coalesce(completed_at, now())
            WHERE wo_no = ${woNo}
          `;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
          Effect.catchTag("InsufficientStock", Effect.die),
        );
        return yield* Effect.orDie(get(woNo));
      });

      /**
       * Puts a complete job back to work (`reopenJob`). What its completion cleared stays:
       * leftover stock written off or freed, board freed, the order line closed.
       */
      const reopen = Effect.fn("WorksOrderRepo.reopen")(function* (woNo: number) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(woNo);
          if (job.status !== "complete") {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(woNo),
              message: job.status === "cancelled" ? "job is cancelled" : "job is not complete",
            });
          }
          yield* reopenJob(sql, woNo);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      const cancel = Effect.fn("WorksOrderRepo.cancel")(function* (
        woNo: number,
        boardPo?: CancelLineBoardPo,
      ) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(woNo);
          if (job.status === "cancelled") return;
          yield* requireOpen(job);
          yield* requireNoTimer(sql, { woNo });
          // The jobs split from it hold what they make for the line under this job's number.
          const splits = yield* liveSplits(sql, woNo);
          if (splits.length > 0 && job.salesOrderLineId !== null) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(woNo),
              message: `job ${splits.join(", ")} was split from it: merge or cancel that first`,
            });
          }
          const counts = yield* sql`
            SELECT ((SELECT count(*) FROM production_bookings b
                     JOIN job_operations o ON o.id = b.job_operation_id WHERE o.wo_no = ${woNo})
                  + (SELECT count(*) FROM material_issues i WHERE i.wo_no = ${woNo})
                  + (SELECT count(*) FROM job_receipts r WHERE r.wo_no = ${woNo}))::float8 AS n,
                   ${sql.literal(OUTWORK_PO_NOS)} AS "outworkPoNos"
            FROM works_orders w WHERE w.wo_no = ${woNo}
          `.pipe(Effect.flatMap(decodeCount));
          if ((counts[0]?.n ?? 0) > 0) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(woNo),
              message: "a job with bookings, material issued or stock received cannot be cancelled",
            });
          }
          const outwork = counts[0]?.outworkPoNos ?? [];
          if (outwork.length > 0) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(woNo),
              message: `the job is with a supplier on PO ${outwork.join(", ")}: cancel its line on the PO first`,
            });
          }
          // Board held for the job goes back to free stock; board on order is cancelled or kept.
          yield* settleJobBoard(sql, ledger, {
            woNo,
            boardPo,
            reference: `WO ${woNo} cancelled`,
          });
          yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${woNo}`;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* Effect.orDie(get(woNo));
      });

      return WorksOrderRepo.of({
        list,
        counts,
        get,
        operation,
        createStock,
        update,
        markPrinted,
        markManyPrinted,
        hold,
        release,
        setCadReady,
        addOperation,
        itemOf,
        setSteps,
        updateOperation,
        deleteOperation,
        reorder,
        plan,
        move,
        unplan,
        unplanned,
        schedule,
        machineJobs,
        completeOperation,
        complete,
        reopen,
        cancel,
        replan,
        whatIf,
        previewMoves,
        undoMoves,
        planHours,
        previewReplan,
        applyMoves,
        arrears,
        rescheduleArrears,
      });
    }),
  ).pipe(Layer.provide(PlanSuggestions.layer));
}
