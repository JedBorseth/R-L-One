import {
  type AddJobOperationInput,
  AlreadyExists,
  type ApplyPlanMovesInput,
  BUSINESS_TIME_ZONE,
  businessDate,
  type CancelLineBoardPo,
  type CompleteOperationInput,
  type CompleteWorksOrderInput,
  type CreateStockWorksOrderInput,
  dateText,
  type HoldWorksOrderInput,
  IsoDate,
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
  type PlanArrearsInput,
  PlanHoursDay,
  type PlanHoursInput,
  type PlanMove,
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
  UnplannedOperation,
  type UpdateJobOperationInput,
  type UpdateWorksOrderInput,
  WorksOrder,
  WorksOrderCounts,
  WorksOrderPallet,
} from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { containsSized, customerMatches } from "../customers/sqlHelpers.ts";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import { DATE_MOVE_JSON, MOVABLE_LINE } from "../sales/dateMoves.ts";
import { JOB_NEEDED_BY } from "../sales/deliveries.ts";
import { actorId } from "../shared/Actor.ts";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { References } from "../shared/References.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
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
import { freeJobOvers } from "./madeStock.ts";
import { operationFlags, outsideProcessOf } from "./operationFlags.ts";
import { outsideMachine } from "./outsideMachine.ts";
import { dueBack, IN_HOUSE, OUTWORK_COST, OUTWORK_PO_NOS, WHOLE_ITEM_PO } from "./outworkSql.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";
import {
  type NewMachine,
  type PlanBoard,
  type PlanStep,
  planBoard,
  pushedLater,
} from "./planMoves.ts";
import { REDO_JOBS } from "./redoSql.ts";
import { reorderedPlan, reorderedSeqs } from "./reorder.ts";
import {
  BOARD_ISSUED,
  BOARD_JOB_COLUMNS,
  BOARD_KINDS,
  BOARD_LAYOUT_JSON,
  BOARD_OVERAGE_PCT,
  BOARD_REQUIRED,
  BOARD_STEP_COLUMNS,
  BOARD_TARGET,
  BOOKABLE,
  BOOKED_HOURS,
  BOOKED_TO_STOCK,
  BOOKING_COLUMNS,
  CUSTOMER_ON_STOP,
  DECIDED_REST_SHEETS,
  ISSUE_COLUMNS,
  JOB_BOARD_PART,
  JOB_COLUMNS,
  JOB_ORDER_NO,
  JOB_RAISED_ON,
  JOB_RUSH,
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
  readIds,
  readOperations,
  readSummaries,
  SHEET_COLUMNS,
  STOCK_BOARD_OVERAGE_PCT,
  WHOLE_HOURS,
  WORKS_ORDER_COLUMNS,
  WORKS_ORDER_FROM,
  WORKS_ORDER_JOINS,
} from "./rows.ts";
import { RUNNING_TIMERS, requireNoTimer, TIMER_OPERATOR, timerIsRunning } from "./runningTimers.ts";
import { ON_PLAN, shippedOut } from "./shippedOut.ts";
import { NEXT_PLACE, PREVIOUS_OPERATION_JOIN } from "./stepSql.ts";
import { setStockCost } from "./stockJobCost.ts";

const decodeWorksOrder = Schema.decodeUnknownEffect(WorksOrder);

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

/** A job's lists as JSON columns, for `works_orders w`. */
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

/** How `DETAIL_LISTS`' lists with dates in them are read. */
const LIST_DECODERS = {
  operations: decodeJsonRows(JobOperation),
  bookings: decodeJsonRows(ProductionBooking),
  materialIssues: decodeJsonRows(MaterialIssue),
  receipts: decodeJsonRows(JobReceipt),
  pallets: decodeJsonRows(WorksOrderPallet),
  leftovers: decodeJsonRows(JobLeftover),
};

const decodeSchedule = Schema.decodeUnknownEffect(MachineSchedule);
const readScheduled = rowsAs(ScheduledOperation);
const readPlanHours = rowsAs(PlanHoursDay);
const readMachineJobs = rowsAs(MachineJob);
const readUnplanned = rowsAs(UnplannedOperation);
const readCounts = rowsAs(WorksOrderCounts);
const readUndoRows = rowsOf({ id: Schema.Int, ...PlanUndoStep.fields.before.fields });
const readCodes = rowsOf({ code: Schema.String });

/** Thrown out of a what-if's transaction to roll it back, carrying what it worked out. */
class WhatIfDone {
  readonly _tag = "WhatIfDone";
  readonly result: PlanWhatIf;
  constructor(result: PlanWhatIf) {
    this.result = result;
  }
}

const JobStatusRow = Schema.Struct({ woNo: Schema.Int, status: Schema.String });
const readJobStatuses = rowsAs(JobStatusRow);
const readJobRows = rowsOf({
  ...JobStatusRow.fields,
  quantity: Schema.Number,
  dueOn: Schema.String,
  partId: Schema.Int,
  salesOrderLineId: Schema.NullOr(Schema.Int),
});

const readOperationLocks = rowsOf({
  id: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
  plannedQty: Schema.Number,
  plannedOn: Schema.NullOr(IsoDate),
  outsideProcessCode: Schema.NullOr(Schema.String),
  complete: Schema.Boolean,
  /** The job's. */
  ...JobStatusRow.fields,
  bookingCount: Schema.Int,
  last: Schema.Boolean,
  outside: Schema.Boolean,
  /** Purchase orders for the step that are open or have had work received. */
  outworkPoNos: Schema.Array(Schema.Int),
  /** The job assembles a kit from its components. */
  isKit: Schema.Boolean,
});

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
const readMachines = rowsAs(MachineRow);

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
const readSheets = rowsAs(SheetRow);
const sheetSize = (row: typeof SheetRow.Type | undefined): SheetSize | null =>
  row && row.sheetWidth16ths !== null && row.sheetLength16ths !== null
    ? { width16ths: row.sheetWidth16ths, length16ths: row.sheetLength16ths }
    : null;

/** `value` of a box's panel, for a spec version `v` with all three sizes that is made here. */
const PANEL = (value: string) => `CASE
  WHEN v.length_16ths > 0 AND v.width_16ths > 0 AND v.depth_16ths > 0 AND NOT v.bought_in
       AND NOT coalesce((SELECT st.two_dimensional FROM styles st WHERE st.id = v.style_id), false)
  THEN ${value} END`;
const BLANKS = (value: string) =>
  `CASE WHEN v.blank_width_16ths > 0 AND v.blank_length_16ths > 0 THEN ${value} END`;

/**
 * What the machines' limits read of a job (`JobFit`) beyond its sheet: a box's panels and
 * the number up, for spec version `v`.
 */
const FIT_COLUMNS = `
  ${PANEL("v.length_16ths")} AS "panelLength16ths",
  ${PANEL("v.width_16ths")} AS "panelWidth16ths",
  greatest(coalesce(v.number_out_deckle * v.number_out_chop, 1), 1) AS "numberUp",
  ${BLANKS("v.blank_width_16ths * v.number_out_deckle")} AS "blanksWidth16ths",
  ${BLANKS("v.blank_length_16ths * v.number_out_chop")} AS "blanksLength16ths",
  greatest(coalesce(v.number_out_deckle, 1), 1) AS "numberOutDeckle",
  greatest(coalesce(cardinality(v.cross_scores_16ths), 0) - 1, 0) AS "crossScoreLines",
  (SELECT count(*) FROM unnest(v.cross_reverse_scores) r
   WHERE r < cardinality(v.cross_scores_16ths))::int AS "reverseScoreLines"`;

/** A step where the plan has it. */
const PlacedRow = Schema.Struct({
  id: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  plannedOn: Schema.NullOr(IsoDate),
  sequenceOnDay: Schema.NullOr(Schema.Int),
  dateLocked: Schema.Boolean,
});
const readPlacedRows = rowsAs(PlacedRow);
const PLACED_COLUMNS = `
  o.id, o.seq, o.machine_code AS "machineCode", o.planned_on::text AS "plannedOn",
  o.sequence_on_day AS "sequenceOnDay", o.date_locked AS "dateLocked"`;

const readReorderRows = rowsOf({
  ...PlacedRow.fields,
  resourceCode: Schema.String,
  piece: SpecRoutePiece,
  complete: Schema.Boolean,
  outside: Schema.Boolean,
  dueBackOn: Schema.NullOr(Schema.String),
  /** Production is booked on it, or work came back from its supplier. */
  booked: Schema.Boolean,
  /** A shop-floor timer is running on it, or stopped for now and not yet booked. */
  timed: Schema.Boolean,
  /** Work has gone out to its supplier. */
  sent: Schema.Boolean,
  /** On a purchase order that is open or has had work received. */
  ordered: Schema.Boolean,
});

/** What moving steps on the plan reads of the steps it can touch. */
const PlanStepRow = Schema.Struct({
  ...PlacedRow.fields,
  woNo: Schema.Int,
  resourceCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  complete: Schema.Boolean,
  shippedOut: Schema.Boolean,
  outside: Schema.Boolean,
});
const readPlanSteps = rowsAs(PlanStepRow);
const readArrearsSteps = rowsOf({ ...PlanStepRow.fields, late: Schema.Boolean });
const readUndoSteps = rowsOf({ ...PlanStepRow.fields, booked: Schema.Boolean });
const PLAN_STEP_COLUMNS = `${PLACED_COLUMNS}, o.wo_no AS "woNo",
  (SELECT coalesce(m.planning_resource_code, m.code) FROM machines m
   WHERE m.code = o.machine_code) AS "resourceCode",
  o.operation_code AS "operationCode",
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

/** `MOVE_FACTS`, by name. */
const readMoveFacts = rowsOf({
  steps: Schema.Array(
    Schema.Struct({ id: Schema.Int, machineCode: Schema.String, bookingCount: Schema.Int }),
  ),
  machines: Schema.Array(Schema.Struct({ ...MachineRow.fields, outsideProcess: Schema.Boolean })),
  alternates: Schema.Array(
    Schema.Struct({ machineCode: Schema.String, alternateCode: Schema.String }),
  ),
  timers: Schema.Array(
    Schema.Struct({
      operationId: Schema.Int,
      machineCode: Schema.String,
      operatorName: Schema.String,
    }),
  ),
  sheets: Schema.Array(Schema.Struct({ woNo: Schema.Int, ...SheetRow.fields })),
});

/** For the moves asked for (`ask`): their steps, machines and what a change of machine checks. */
const MOVE_FACTS = `
  ${jsonRows(
    `SELECT o.id, o.machine_code AS "machineCode",
            (SELECT count(*) FROM production_bookings b WHERE b.job_operation_id = o.id)::int
              AS "bookingCount"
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

/** A step's place in its day's run order from 0, as moves give it; the plan counts from 1. */
const placeOf = (step: { readonly sequenceOnDay: number | null }) =>
  step.sequenceOnDay === null ? null : Math.max(0, step.sequenceOnDay - 1);

const readDone = rowsOf({ n: Schema.Number, outworkPoNos: Schema.Array(Schema.Int) });

const readOnHand = rowsOf({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
});

const readCompletionChecks = rowsOf({
  boardMissing: Schema.Boolean,
  nothingBooked: Schema.Boolean,
});

const readOrderLineLocks = rowsOf({
  status: Schema.String,
  outstanding: Schema.Number,
  /** Closed before all of it shipped. */
  short: Schema.Boolean,
});

/** Quantities in integer hundredths (the columns are numeric(14, 2)). */
const cents = (value: number) => Math.round(value * 100);

/** The columns of `values` given a value (null is one), to update. */
const given = (values: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

/** The highest id an `integer` column holds. */
const MAX_ID = 2_147_483_647;

/** For moves that only take steps off the plan: no day is looked up. */
const NO_CALENDAR: CalendarView = { day: () => ({ hours: 0, catchUp: false }) };

/** Past every planned day: a calendar read to here has all the dated days there are. */
const FAR_AHEAD = "9999-12-31" as IsoDate;

/** At most this many days on one machine schedule. */
const MAX_SCHEDULE_DAYS = 92;

export const listLimit = (limit: number | undefined) => Math.min(limit ?? 100, 500);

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

/**
 * Works orders: reading jobs, editing their routing, manual planning and closing them out.
 * Bookings and material issues live in `BookingService`.
 */
export class WorksOrderRepo extends Context.Service<WorksOrderRepo>()(
  "rl-one/production/WorksOrderRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const calendar = yield* ProductionCalendar;
      const jobs = yield* JobFactory;
      const suggestions = yield* PlanSuggestions;
      const ledger = yield* StockLedger;

      /** A save, all or nothing, then the job as it is now. */
      const savedJob = <A, E, R>(
        save: Effect.Effect<A, E, R>,
        job: number | { readonly woNo: number },
      ) =>
        save.pipe(
          atomic(sql),
          Effect.andThen(Effect.orDie(get(typeof job === "number" ? job : job.woNo))),
        );

      /** The same, then the step. */
      const savedStep = <A, E, R>(
        save: Effect.Effect<A, E, R>,
        { operationId }: { readonly operationId: number },
      ) => save.pipe(atomic(sql), Effect.andThen(Effect.orDie(operation(operationId))));

      /** The same, then the steps of the job whose number the save gives. */
      const savedRoute = <E, R>(save: Effect.Effect<number, E, R>) =>
        save.pipe(atomic(sql), Effect.flatMap(operationsOf));

      const operationsOf = (woNo: number) =>
        sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o
          WHERE o.wo_no = ${woNo} ORDER BY o.seq
        `.pipe(readOperations);

      const operation = Effect.fn("WorksOrderRepo.operation")(function* (id: number) {
        const [row] = yield* sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o WHERE o.id = ${id}
        `.pipe(readOperations);
        if (!row) return yield* notFound("JobOperation", id);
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
        if (!row) return yield* notFound("WorksOrder", woNo);
        const lists: Record<string, unknown> = {};
        for (const [name, decode] of Object.entries(LIST_DECODERS)) {
          lists[name] = yield* decode(row[name]);
        }
        return yield* decodeWorksOrder({ ...row, ...lists }).pipe(Effect.orDie);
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
        `.pipe(readSummaries);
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
        `.pipe(readCounts);
        return rows[0]!;
      });

      /** Lock a job for a write; fails if it does not exist. */
      const lockJob = Effect.fn("WorksOrderRepo.lockJob")(function* (woNo: number) {
        const [row] = yield* sql`
          SELECT wo_no AS "woNo", status, quantity::float8 AS quantity, part_id AS "partId",
                 due_on::text AS "dueOn", sales_order_line_id AS "salesOrderLineId"
          FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE
        `.pipe(readJobRows);
        if (!row) return yield* notFound("WorksOrder", woNo);
        return row;
      });
      const jobState = (woNo: number, message: string) => invalidState("WorksOrder", woNo, message);

      const requireOpen = ({ woNo, status }: { readonly woNo: number; readonly status: string }) =>
        status === "complete" || status === "cancelled"
          ? Effect.fail(jobState(woNo, `job is ${status}`))
          : Effect.void;

      /** Lock an operation and its job for a write: the job first, as every plan write does. */
      const lockOperation = Effect.fn("WorksOrderRepo.lockOperation")(function* (id: number) {
        const [row] = yield* sql`
          SELECT o.id, o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.setup_minutes AS "setupMinutes",
                 o.run_speed::float8 AS "runSpeed", o.operators,
                 o.planned_qty::float8 AS "plannedQty", o.planned_on::text AS "plannedOn",
                 o.outside_process_code AS "outsideProcessCode",
                 o.completed_at IS NOT NULL AS complete,
                 w.status,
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
        `.pipe(readOperationLocks);
        if (!row) return yield* notFound("JobOperation", id);
        return row;
      });

      const opState = (id: number, message: string) => invalidState("JobOperation", id, message);
      /** `lockOperation`, for a change only a step still to do takes. */
      const lockStepToDo = Effect.fnUntraced(function* (id: number) {
        const op = yield* lockOperation(id);
        yield* requireOpen(op);
        if (op.complete) return yield* opState(id, "operation is complete");
        return op;
      });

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
      /** The job's board sheet, as `get` reads it; null when the spec does not say. */
      const sheetOf = (woNo: number) =>
        sql`
          SELECT ${sql.literal(SHEET_COLUMNS)}
          FROM works_orders w JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          WHERE w.wo_no = ${woNo}
        `.pipe(
          readSheets,
          Effect.map(([row]) => sheetSize(row)),
        );

      const machineDefaults = Effect.fn("WorksOrderRepo.machineDefaults")(function* (code: string) {
        const [row] = yield* sql`
          SELECT ${sql.literal(MACHINE_COLUMNS)} FROM machines m WHERE m.code = ${code}
        `.pipe(readMachines);
        if (!row) return yield* notFound("Machine", code);
        return row;
      });

      const createStock = Effect.fn("WorksOrderRepo.createStock")(
        function* (input: CreateStockWorksOrderInput) {
          const [part] = yield* sql<{ kind: string; sampleOnly: boolean }>`
            SELECT p.kind,
                   (coalesce(v.status NOT IN ('approved', 'live'), false)
                    AND ${sql.literal(SAMPLE_ONLY_PART("p"))}) AS "sampleOnly"
            FROM parts p LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE p.id = ${input.partId}
          `;
          if (!part) return yield* notFound("Part", input.partId);
          if (part.kind !== "finished") {
            return yield* invalid("a job needs a finished part (an item version)");
          }
          if (part.sampleOnly) {
            // Its part is there only because a sample of it was made.
            return yield* invalid("the item is not approved yet: only a sample of it can be made");
          }
          const woNo = yield* sequences.next("job");
          yield* jobs.create({ ...input, woNo, salesOrderLineId: null });
          yield* setStockCost(sql, woNo);
          return woNo;
        },
        atomic(sql),
        Effect.flatMap((woNo) => Effect.orDie(get(woNo))),
      );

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
        const job = yield* lockJob(input.woNo);
        yield* requireOpen(job);
        yield* refuseChangedJob(input);
        const patch = given({
          job_notes: input.jobNotes,
          special_requirements: input.specialRequirements,
          quantity: input.quantity,
          due_on: input.dueOn,
        });
        if (Object.keys(patch).length > 0) {
          const { quantity = job.quantity, dueOn = job.dueOn } = input;
          const voided = yield* voidSheetFor(sql, job, { quantity, dueOn });
          const late = dueOn === job.dueOn ? null : yield* plannedAfterDue(sql, job.woNo, dueOn);
          const said = [
            ...(quantity === job.quantity ? [] : [quantityMove(job.quantity, quantity)]),
            ...(dueOn === job.dueOn ? [] : [dueMove(job.dueOn, dueOn)]),
            ...(late === null ? [] : [late]),
          ];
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
      }, savedJob);

      const markPrinted = Effect.fn("WorksOrderRepo.markPrinted")(function* (woNo: number) {
        const job = yield* lockJob(woNo);
        if (job.status === "cancelled") yield* requireOpen(job);
        yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${woNo}`;
      }, savedJob);

      /** `markPrinted` for several, in one save; those it can't be done for are named. */
      const markManyPrinted = Effect.fn("WorksOrderRepo.markManyPrinted")(function* (
        woNos: ReadonlyArray<number>,
      ) {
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
      }, atomic(sql));

      /** Puts an open job on hold, or changes why it is: no timer is started on it. */
      const hold = Effect.fn("WorksOrderRepo.hold")(function* (input: HoldWorksOrderInput) {
        yield* requireOpen(yield* lockJob(input.woNo));
        yield* refuseChangedJob(input);
        // A new reason keeps the day the hold began.
        yield* sql`
            UPDATE works_orders
            SET held_at = coalesce(held_at, now()), held_by = ${yield* actorId},
                hold_reason = ${input.reason}
            WHERE wo_no = ${input.woNo}
          `;
      }, savedJob);

      const release = Effect.fn("WorksOrderRepo.release")(function* (woNo: number) {
        yield* requireOpen(yield* lockJob(woNo));
        yield* sql`
            UPDATE works_orders SET held_at = NULL, held_by = NULL, hold_reason = NULL
            WHERE wo_no = ${woNo}
          `;
      }, savedJob);

      /** Marks a job's CAD as ready, or not. It stops nothing. */
      const setCadReady = Effect.fn("WorksOrderRepo.setCadReady")(function* (
        input: SetJobCadReadyInput,
      ) {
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
      }, savedJob);

      /** A step's columns, the machine's standards wherever the step names none. */
      const stepRow = Effect.fn("WorksOrderRepo.stepRow")(function* (
        woNo: number,
        step: Omit<SpecRouteOpInput, "machineCode"> & { readonly machineCode?: string | undefined },
        sheet: SheetSize | null,
      ) {
        const stand =
          step.machineCode === undefined && step.outsideProcessCode
            ? // Where the step stands until somebody brings it in-house: a machine of ours that does
              // the work, else the one of the step before it.
              yield* outsideMachine(
                sql,
                step.outsideProcessCode,
                sql`(SELECT max(o.seq) FROM job_operations o
                     WHERE o.wo_no = ${woNo} AND o.machine_code = m.code AND o.seq < ${step.seq})`,
              )
            : null;
        const machineCode = step.machineCode ?? stand?.code;
        if (machineCode === undefined) {
          return yield* invalid("choose the machine the step runs on");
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

      /** The item version the jobs make; refused when they are of more than one. */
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
        if (missing !== undefined) return yield* notFound("WorksOrder", missing);
        const first = rows[0]!;
        const { specNo, versionNo } = first;
        if (specNo === null || versionNo === null) {
          return yield* invalid(`job ${first.woNo} is not for an item`);
        }
        const other = rows.find((r) => r.specNo !== specNo || r.versionNo !== versionNo);
        if (other) {
          return yield* invalid(`jobs ${first.woNo} and ${other.woNo} are not for the same item`);
        }
        return { specNo, versionNo };
      });

      /** The whole route of jobs with no steps yet, planned on their suggested days. */
      const setSteps = Effect.fn("WorksOrderRepo.setSteps")(function* (
        input: Pick<SetJobStepsInput, "woNos" | "steps">,
      ) {
        if (new Set(input.steps.map((s) => s.seq)).size !== input.steps.length) {
          return yield* invalid("two steps have the same sequence");
        }
        yield* Effect.gen(function* () {
          for (const woNo of [...new Set(input.woNos)].sort((a, b) => a - b)) {
            const job = yield* lockJob(woNo);
            yield* requireOpen(job);
            if ((yield* operationsOf(woNo)).length > 0) {
              return yield* jobState(woNo, "the job has steps already: change them on the job");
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
        }).pipe(atomic(sql));
      });

      const addOperation = Effect.fn("WorksOrderRepo.addOperation")(
        function* (input: AddJobOperationInput) {
          const job = yield* lockJob(input.woNo);
          yield* requireOpen(job);
          const step = yield* stepRow(job.woNo, input, yield* sheetOf(job.woNo));
          const outside = step.outside_process_code;
          if (outside !== null && input.plannedOn !== undefined) {
            return yield* invalid("a step done outside is not planned on a machine");
          }
          const ops = yield* operationsOf(job.woNo);
          if (ops.some((o) => o.seq === input.seq)) {
            return yield* new AlreadyExists({
              entity: "JobOperation",
              key: `${job.woNo}/${input.seq}`,
            });
          }
          if (ops.some((o) => o.seq > input.seq && o.bookingCount > 0)) {
            return yield* jobState(job.woNo, "a later operation already has bookings");
          }
          const plannedOn =
            input.plannedOn === undefined
              ? null
              : yield* calendar.planDay(step.machine_code, input.plannedOn);
          const [row] = yield* sql<{ id: number }>`
            INSERT INTO job_operations ${sql.insert({
              ...step,
              wo_no: job.woNo,
              planned_qty: job.quantity,
              planned_on: plannedOn,
            })}
            RETURNING id
          `;
          const { id } = row!;
          // A step added to a job that is already planned goes on its suggested day, as a new
          // job's steps do. A route being built step by step on an unplanned job stays
          // unplanned until it is whole: its suggestions are then accepted together.
          if (plannedOn === null && outside === null && ops.some((o) => o.plannedOn !== null)) {
            yield* suggestions.plan(job.woNo, [id]);
          }
          return id;
        },
        atomic(sql),
        Effect.flatMap((id) => Effect.orDie(operation(id))),
      );

      /** What sending a step out changes; refused once work is booked or timed on it. */
      const sentOutside = Effect.fnUntraced(function* (
        op: { readonly id: number; readonly woNo: number; readonly bookingCount: number },
        process: string,
      ) {
        if (op.bookingCount > 0) {
          return yield* opState(op.id, "an operation with bookings cannot be sent outside");
        }
        yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
        return {
          outside_process_code: process,
          planned_on: null,
          sequence_on_day: null,
          date_locked: false,
        };
      });

      const updateOperation = Effect.fn("WorksOrderRepo.updateOperation")(function* (
        input: UpdateJobOperationInput,
      ) {
        const op = yield* lockStepToDo(input.operationId);
        const { woNo, id: operationId } = op;
        yield* refuseChanged({ entity: "JobOperation", key: String(op.id) }, input, op);
        const patch: Record<string, unknown> = {};
        if (input.machineCode !== undefined && input.machineCode !== op.machineCode) {
          if (op.bookingCount > 0) {
            return yield* opState(op.id, "an operation with bookings cannot change machine");
          }
          yield* requireNoTimer(sql, { woNo, operationId });
          // A move takes the new machine's standards unless the request says otherwise,
          // and a planned date moves to a day the new machine works.
          const target = yield* machineDefaults(input.machineCode);
          Object.assign(patch, standardsOf(target, yield* sheetOf(woNo)));
          if (op.plannedOn && !op.outside) {
            const plannedOn = yield* calendar.planDay(target.code, op.plannedOn);
            if (plannedOn !== op.plannedOn) patch.planned_on = plannedOn;
          }
        }
        // Booked time is costed with the step's crew and speed, and reported against its
        // setup and operation: once work is booked they stay, as the machine does.
        const figures = ["operationCode", "setupMinutes", "runSpeed", "operators"] as const;
        if (
          op.bookingCount > 0 &&
          figures.some((name) => input[name] !== undefined && input[name] !== op[name])
        ) {
          return yield* opState(
            op.id,
            "an operation with bookings keeps its operation, setup, speed and crew",
          );
        }
        yield* references.check("operationCode", "operation_code", input.operationCode);
        // A timer on the step was started under the old operation's rules (timed at all,
        // or beside other jobs: WIPm003), so the operation stays until it stops.
        if (input.operationCode !== undefined && input.operationCode !== op.operationCode) {
          yield* requireNoTimer(sql, { woNo, operationId });
        }
        const standards = given({
          operation_code: input.operationCode,
          setup_minutes: input.setupMinutes,
          run_speed: input.runSpeed,
          operators: input.operators,
          planned_qty: input.plannedQty,
        });
        Object.assign(patch, standards);
        const sentTo = input.outsideProcessCode;
        if (sentTo !== undefined) {
          yield* references.check("outsideProcessCode", "outside_process", sentTo);
          yield* requireNotOrdered(op);
          if (sentTo !== null && !op.outside) {
            Object.assign(patch, yield* sentOutside(op, sentTo));
          }
          patch.outside_process_code = sentTo;
        }
        // What the step ends up with: a cleared operation (null) is none, not the old one.
        const operationCode = (
          "operation_code" in patch ? patch.operation_code : op.operationCode
        ) as string | null;
        const machineCode = (patch.machine_code ?? op.machineCode) as string;
        // A step that ends up on a supplier's operation (WIPm003 outside process) goes out.
        if (
          !op.outside &&
          sentTo === undefined &&
          ("operation_code" in patch || "machine_code" in patch)
        ) {
          const outside = yield* outsideProcessOf(sql, {
            operationCode,
            machineCode,
            outsideProcessCode: undefined,
          });
          if (outside !== null) Object.assign(patch, yield* sentOutside(op, outside));
        } else if (op.outside && sentTo === null) {
          const flags = yield* operationFlags(sql, operationCode, machineCode);
          if (flags.outsideProcess) {
            return yield* invalid(
              `${operationCode} operations are done by a supplier; change the step's operation to bring it in-house`,
            );
          }
        }
        if (Object.keys(patch).length > 0) {
          yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${op.id}`;
        }
        if (patch.planned_on) yield* pushLater(op, patch.planned_on as IsoDate);
      }, savedStep);

      const deleteOperation = Effect.fn("WorksOrderRepo.deleteOperation")(function* (id: number) {
        const op = yield* lockOperation(id);
        yield* requireOpen(op);
        if (op.bookingCount > 0) {
          return yield* opState(id, "an operation with bookings cannot be deleted");
        }
        if (op.complete) return yield* opState(id, "operation is complete");
        yield* requireNotOrdered(op);
        yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
        yield* sql`DELETE FROM job_operations WHERE id = ${id}`;
      }, atomic(sql));

      /**
       * Puts the job's steps in the order `to`, if they are still in the order `from`. The plan
       * follows (`reorderedPlan`); everything else that depends on the order (the current step,
       * the last step, what is loaded) is worked out from the step numbers as it is read.
       */
      const reorder = Effect.fn("WorksOrderRepo.reorder")(function* (
        input: ReorderJobOperationsInput,
      ) {
        const job = yield* lockJob(input.woNo);
        yield* requireOpen(job);
        const before = yield* sql`
            SELECT ${sql.literal(PLACED_COLUMNS)}, o.piece,
                   coalesce(m.planning_resource_code, m.code) AS "resourceCode",
                   o.completed_at IS NOT NULL AS complete,
                   o.outside_process_code IS NOT NULL AS outside,
                   ${sql.literal(dueBack("o"))}::text AS "dueBackOn",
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
          `.pipe(readReorderRows);
        const same = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
          a.length === b.length && a.every((id, i) => id === b[i]);
        const ids = before.map((s) => s.id);
        if (!same(input.from, ids)) return yield* new JobRouteChanged({ woNo: job.woNo });
        const byId = new Map(before.map((s) => [s.id, s]));
        const after = input.to.flatMap((id) => byId.get(id) ?? []);
        if (input.to.length !== ids.length || new Set(after).size !== ids.length) {
          return yield* invalid("the new order needs each of the job's steps once");
        }
        if (same(input.to, ids)) return job.woNo;

        const refuse = (message: string) => jobState(job.woNo, message);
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
        for (const s of after) {
          const seq = seqs.get(s.id);
          const { plannedOn, sequenceOnDay } = plan.slots.get(s.id) ?? s;
          const patch = {
            ...(seq === s.seq ? {} : { seq }),
            ...(plannedOn === s.plannedOn ? {} : { planned_on: plannedOn }),
            ...(sequenceOnDay === s.sequenceOnDay ? {} : { sequence_on_day: sequenceOnDay }),
          };
          if (Object.keys(patch).length === 0) continue;
          yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${s.id}`;
        }
        return job.woNo;
      }, savedRoute);

      type Placed = Pick<PlanStep, "id" | "woNo" | "plannedOn" | "machineCode">;

      /** The step is no longer where the change to it found it. */
      const movedSince = (was: PlannedAt | undefined, now: Placed) =>
        was !== undefined &&
        (was.plannedOn !== now.plannedOn || was.machineCode !== now.machineCode);
      const movedMeanwhile = (moved: ReadonlyArray<Placed>) =>
        opState(
          moved[0]!.id,
          `Somebody else changed the plan meanwhile: ${moved
            .map(
              (o) =>
                `job ${o.woNo} is now ${o.plannedOn ? `on ${o.machineCode}, ${dateText(o.plannedOn)}` : "off the plan"}`,
            )
            .join("; ")}`,
        );

      const refuseMoved = (was: PlannedAt | undefined, now: Placed) =>
        movedSince(was, now) ? Effect.fail(movedMeanwhile([now])) : Effect.void;
      /** Steps of a job still to do that are `where`, in order and locked. */
      const lockPlaced = (where: Statement.Fragment) =>
        sql`
          SELECT ${sql.literal(PLACED_COLUMNS)} FROM job_operations o
          WHERE ${where} AND o.completed_at IS NULL
          ORDER BY o.seq
          FOR UPDATE
        `.pipe(readPlacedRows);

      /**
       * Moves the job's later planned operations that are not locked so none runs before the
       * one planned on `plannedOn`: each goes to its machine's next working day after the
       * operation before it. Joins the caller's transaction.
       */
      const pushLater = Effect.fn("WorksOrderRepo.pushLater")(function* (
        op: { readonly woNo: number; readonly seq: number },
        plannedOn: IsoDate,
      ) {
        const later = yield* lockPlaced(sql`o.wo_no = ${op.woNo} AND o.seq > ${op.seq}`);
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
        const op = yield* lockStepToDo(input.operationId);
        yield* requireInHouse(op);
        const plannedOn = yield* calendar.planDay(op.machineCode, input.plannedOn);
        // On that day already: the same change sent again.
        if (op.plannedOn !== plannedOn) yield* refuseMoved(input.was, op);
        const patch = given({
          planned_on: plannedOn,
          sequence_on_day: input.sequenceOnDay,
          date_locked: input.lock,
        });
        yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${op.id}`;
        if (input.pushLater ?? true) yield* pushLater(op, plannedOn);
        return op.woNo;
      }, savedRoute);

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
        const steps = yield* lockPlaced(
          sql`o.wo_no = ${job.woNo} AND o.outside_process_code IS NULL`,
        );
        for (const was of input.was ?? []) {
          const now = steps.find((s) => s.id === was.operationId);
          if (now) yield* refuseMoved(was, { ...now, woNo: job.woNo });
        }
        if (steps.length === 0)
          return yield* jobState(job.woNo, "the job has no steps left to plan");
        if (input.startOn === undefined) {
          const days = new Map(
            (yield* suggestions.afresh(job.woNo)).map((s) => [s.operationId, s.suggestedOn]),
          );
          return steps.map((step) => ({ step, day: days.get(step.id) ?? step.plannedOn }));
        }
        const planned: Array<{ step: (typeof steps)[number]; day: IsoDate | null }> = [];
        let previous: IsoDate | null = null;
        for (const step of steps) {
          const day: IsoDate =
            step.dateLocked && step.plannedOn !== null
              ? step.plannedOn
              : previous === null
                ? yield* calendar.planDay(step.machineCode, input.startOn)
                : yield* calendar.nextWorkingDay(step.machineCode, previous, { after: true });
          planned.push({ step, day });
          previous = day;
        }
        return planned;
      });

      /** Re-plans the job's dates (`replanWorksOrder`). */
      const replan = Effect.fn("WorksOrderRepo.replan")(function* (input: ReplanWorksOrderInput) {
        for (const { step, day } of yield* replanDays(input)) {
          if (day === step.plannedOn) continue;
          yield* sql`
              UPDATE job_operations SET planned_on = ${day}, sequence_on_day = NULL
              WHERE id = ${step.id}
            `;
        }
        return input.woNo;
      }, savedRoute);

      /** `shifts` with the days their jobs are due. */
      const planShifts = Effect.fnUntraced(function* (
        shifts: ReadonlyArray<{
          readonly step: Pick<PlanStep, "id" | "woNo" | "seq" | "machineCode">;
          readonly was: Pick<PlanStep, "plannedOn" | "sequenceOnDay">;
          readonly to: string | null;
          readonly asked: boolean;
        }>,
      ) {
        const rows = yield* sql<{ woNo: number; dueOn: IsoDate }>`
          SELECT wo_no AS "woNo", due_on::text AS "dueOn" FROM works_orders
          WHERE wo_no = ANY (${[...new Set(shifts.map(({ step }) => step.woNo))]}::int[])
        `;
        const due = new Map(rows.map((r) => [r.woNo, r.dueOn]));
        return shifts.map(
          ({ step, was, to, asked }) =>
            new PlanShift({
              operationId: step.id,
              woNo: step.woNo,
              seq: step.seq,
              machineCode: step.machineCode,
              from: was.plannedOn as IsoDate | null,
              fromPosition: placeOf(was),
              to: to as IsoDate | null,
              jobDueOn: due.get(step.woNo)!,
              asked,
            }),
        );
      });

      /** The steps whose day `replan` would change; nothing saved. */
      const previewReplan = Effect.fn("WorksOrderRepo.previewReplan")(function* (
        input: ReplanWorksOrderInput,
      ) {
        const moved = (yield* replanDays(input)).filter(({ step, day }) => day !== step.plannedOn);
        return yield* planShifts(
          moved.map(({ step, day }) => ({
            step: { ...step, woNo: input.woNo },
            was: step,
            to: day,
            asked: true,
          })),
        );
      }, atomic(sql));

      /**
       * Saves where steps are on the plan, and the machine of those that changed it. Speeds go
       * as text: whole and part numbers do not mix in one array parameter.
       */
      const savePlan = (
        steps: ReadonlyArray<
          Pick<PlanStep, "id" | "machineCode" | "operationCode" | "standards"> &
            Pick<PlanStep, "plannedOn" | "sequenceOnDay" | "dateLocked">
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
      /** Saves what the board's moves changed, step by step; what `undoPlanMoves` puts back. */
      const saveBoard = Effect.fnUntraced(function* (board: PlanBoard) {
        const undo = yield* undoOf(board.outcome());
        for (const set of board.changes()) yield* savePlan(set);
        return undo;
      });

      /** The steps named and the status of each of their jobs, those locked, lowest first. */
      const lockJobsOf = Effect.fnUntraced(function* (
        of: ReadonlyArray<{ readonly operationId: number }>,
      ) {
        // An id past the column's range is no step, and would not go in an integer array.
        const ids = [...new Set(of.map((m) => m.operationId))].filter((id) => id <= MAX_ID);
        const rows = yield* sql`
          SELECT w.wo_no AS "woNo", w.status FROM works_orders w
          WHERE w.wo_no IN (SELECT o.wo_no FROM job_operations o WHERE o.id = ANY (${ids}::int[]))
          ORDER BY w.wo_no
          FOR NO KEY UPDATE
        `.pipe(readJobStatuses);
        return { ids, jobStatus: new Map(rows.map((j) => [j.woNo, j.status])) };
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
        const { ids, jobStatus } = yield* lockJobsOf(moves);
        const jobNos = [...jobStatus.keys()];
        const asked = [
          ...new Set(moves.flatMap((m) => (m.machineCode === undefined ? [] : [m.machineCode]))),
        ];
        const [facts] = yield* sql`
          SELECT ${sql.literal(MOVE_FACTS)}
          FROM (SELECT ${ids}::int[] AS ids, ${jobNos}::int[] AS jobs, ${asked}::text[] AS codes) ask
        `.pipe(readMoveFacts);
        const { alternates, timers } = facts!;
        const moved = new Map(facts!.steps.map((s) => [s.id, s]));
        const machines = new Map(facts!.machines.map((m) => [m.code, m]));
        const sheets = new Map(facts!.sheets.map((s) => [s.woNo, s]));

        const [from] = moves.flatMap((m) => m.plannedOn ?? []).sort();
        const view =
          from === undefined
            ? NO_CALENDAR
            : yield* calendar.view([...machines.keys()], from, FAR_AHEAD);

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
        `.pipe(readPlanSteps);
        if (options.refuseMovedMeanwhile) {
          const was = new Map(
            moves.flatMap((m) => (m.was ? [[m.operationId, m.was] as const] : [])),
          );
          const elsewhere = steps.filter((o) => movedSince(was.get(o.id), o));
          if (elsewhere.length > 0) return yield* movedMeanwhile(elsewhere);
        }
        const board = planBoard(steps, view);

        for (const m of moves) {
          const op = board.step(m.operationId);
          const fact = moved.get(m.operationId);
          if (!op || !fact) return yield* notFound("JobOperation", m.operationId);
          yield* requireOpen({ woNo: op.woNo, status: jobStatus.get(op.woNo)! });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          if (m.plannedOn === null) {
            board.clear(op.id);
            continue;
          }
          yield* requireInHouse(op);
          let machine: NewMachine | undefined;
          if (m.machineCode !== undefined && m.machineCode !== op.machineCode) {
            if (fact.bookingCount > 0) {
              return yield* opState(op.id, "an operation with bookings cannot change machine");
            }
            const running = timers.find((t) => t.operationId === op.id);
            if (running) return yield* timerIsRunning(op.woNo, running);
            const target = machines.get(m.machineCode);
            if (!target) return yield* invalid(`unknown machine ${m.machineCode}`);
            if (!target.active) return yield* invalid(`${target.code} is not in use`);
            const sameResource = target.resourceCode === op.resourceCode;
            const sameOperation =
              op.operationCode !== null && target.operationCode === op.operationCode;
            // A machine kept as an alternate (WIPm002a) can take the step too.
            const kept = alternates.some(
              (a) => a.machineCode === op.machineCode && a.alternateCode === target.code,
            );
            if (!sameResource && !sameOperation && !kept) {
              return yield* invalid(
                `${target.code} does not do the work of ${op.machineCode}. To run the step on it anyway, open the job and press Change machine`,
              );
            }
            if (target.outsideProcess) {
              return yield* invalid(
                `${target.code} runs ${target.operationCode} operations, which a supplier does; send the step out from the job`,
              );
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

      /** The planning board's drag and drop: machine, day and place in the day's run order. */
      const move = Effect.fn("WorksOrderRepo.move")(function* (input: MoveOperationInput) {
        const board = yield* makeMoves([input], { refuseMovedMeanwhile: true });
        yield* savePlan(board.outcome());
        return board.step(input.operationId)!.woNo;
      }, savedRoute);

      /** Takes an operation off the plan (back to the board's drawer). */
      const unplan = Effect.fn("WorksOrderRepo.unplan")(function* (id: number, was?: PlannedAt) {
        const op = yield* lockStepToDo(id);
        if (op.plannedOn !== null) yield* refuseMoved(was, op);
        yield* sql`
            UPDATE job_operations SET planned_on = NULL, sequence_on_day = NULL, date_locked = false
            WHERE id = ${op.id}
          `;
        return op.woNo;
      }, savedRoute);

      const unplanned = Effect.fn("WorksOrderRepo.unplanned")(function* () {
        return yield* sql`
          SELECT ${sql.literal(BOARD_STEP_COLUMNS)}, ${sql.literal(BOARD_JOB_COLUMNS)},
                 ${sql.literal(CUSTOMER_ON_STOP)} AS "customerOnStop",
                 ${sql.literal(JOB_BOARD_JSON)} AS board
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          ${sql.literal(PREVIOUS_OPERATION_JOIN)}
          WHERE o.planned_on IS NULL AND o.completed_at IS NULL
            AND ${sql.literal(ON_PLAN)} AND ${sql.literal(IN_HOUSE)}
          ORDER BY w.due_on, o.wo_no, o.seq
        `.pipe(readUnplanned);
      });

      /** Planned operations as the schedule lists them, by machine, day and run order. */
      const scheduledRows = (where: ReadonlyArray<Statement.Fragment>) =>
        sql`
          SELECT ${sql.literal(BOARD_STEP_COLUMNS)}, o.date_locked AS "dateLocked",
                 ${sql.literal(WHOLE_HOURS)} AS "wholeHours",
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
        `.pipe(readScheduled);

      const isMachine = (code: string) =>
        sql`SELECT code FROM machines WHERE code = ${code}`.pipe(
          readCodes,
          Effect.map((rows) => rows.length > 0),
        );

      const schedule = Effect.fn("WorksOrderRepo.schedule")(function* (
        input: MachineScheduleInput,
      ) {
        const span = daysBetween(input.from, input.to);
        if (span < 0) return yield* invalid("The first date is after the last date");
        if (span > MAX_SCHEDULE_DAYS) {
          return yield* invalid(`a schedule covers at most ${MAX_SCHEDULE_DAYS} days`);
        }
        if (input.machineCode !== undefined && !(yield* isMachine(input.machineCode))) {
          return yield* invalid(`unknown machine ${input.machineCode}`);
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
                readCodes,
                Effect.map((rows) => rows.map((r) => r.code)),
              );
        // Independent reads: run them side by side rather than one round trip after another.
        // The machines' calendars need only the machines, not the operations.
        const [operations, [machines, calendars]] = yield* Effect.all(
          [
            scheduledRows(where),
            Effect.flatMap(machinesQuery, (machines) =>
              Effect.map(
                calendar.daysByMachine(machines, input.from, input.to),
                (calendars) => [machines, calendars] as const,
              ),
            ),
          ],
          { concurrency: "unbounded" },
        );
        const byDay = Arr.groupBy(operations, (o) => `${o.machineCode} ${o.plannedOn}`);
        const days = machines.flatMap((machineCode) =>
          (calendars.get(machineCode) ?? []).map(({ day, hours, catchUp }) => {
            const onDay = byDay[`${machineCode} ${day}`] ?? [];
            return {
              machineCode,
              day,
              operationCount: onDay.filter((o) => o.completedAt === null).length,
              plannedHours: onDay.reduce((sum, o) => sum + o.estimatedHours, 0),
              capacityHours: hours,
              catchUp,
            };
          }),
        );
        return yield* decodeSchedule({ from: input.from, to: input.to, operations, days }).pipe(
          Effect.orDie,
        );
      });

      /**
       * OrderlineBOX's What If: the moves are made in a transaction, the schedule and the drawer
       * read inside it, and the transaction rolled back, so the hours, loads and pushed dates are
       * exactly what saving would give.
       */
      const whatIf = Effect.fn("WorksOrderRepo.whatIf")(
        function* (input: PlanWhatIfInput) {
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
        },
        atomic(sql),
        Effect.catchTag("WhatIfDone", (done) => Effect.succeed(done.result)),
      );

      /** The steps whose day moves would change; none of them saved. */
      const previewMoves = Effect.fn("WorksOrderRepo.previewMoves")(function* (
        input: PreviewPlanMovesInput,
      ) {
        const asked = new Set(input.moves.map((m) => m.operationId));
        const shifted = (yield* makeMoves(input.moves)).shifted();
        const shifts = yield* planShifts(
          shifted.map(({ step, was }) => ({
            step,
            was,
            to: step.plannedOn,
            asked: asked.has(step.id),
          })),
        );
        return shifts.sort((a, b) => a.woNo - b.woNo || a.seq - b.seq);
      }, atomic(sql));

      /** What `undoPlanMoves` needs to put `after`, not saved yet, back as the steps are now. */
      const undoOf = Effect.fnUntraced(function* (after: ReadonlyArray<PlanStep>) {
        const ends = new Map(after.map((s) => [s.id, s]));
        const rows = yield* sql`
          SELECT ${sql.literal(PLACED_COLUMNS)}, o.operation_code AS "operationCode",
                 o.setup_minutes AS "setupMinutes", o.run_speed::float8 AS "runSpeed", o.operators
          FROM job_operations o WHERE o.id = ANY (${[...ends.keys()]}::int[]) ORDER BY o.id
        `.pipe(readUndoRows);
        return rows.map(({ id, ...before }): PlanUndoStep => {
          const { plannedOn, machineCode } = ends.get(id)!;
          return {
            operationId: id,
            now: { plannedOn: plannedOn as IsoDate | null, machineCode },
            before,
          };
        });
      });

      /** Saves moves, all or none; how many, and what puts them back. */
      const applyMoves = Effect.fn("WorksOrderRepo.applyMoves")(function* (
        input: ApplyPlanMovesInput,
      ) {
        const board = yield* makeMoves(input.moves, { refuseMovedMeanwhile: true });
        return { moved: input.moves.length, undo: yield* saveBoard(board) };
      }, atomic(sql));

      /** Puts a bulk move back as it was, all or none; how many steps. */
      const undoMoves = Effect.fn("WorksOrderRepo.undoMoves")(function* (
        input: UndoPlanMovesInput,
      ) {
        // Jobs, then steps, each in order: as every move locks them.
        const { ids, jobStatus } = yield* lockJobsOf(input.steps);
        const now = yield* sql`
            SELECT ${sql.literal(PLAN_STEP_COLUMNS)},
                   EXISTS (SELECT 1 FROM production_bookings b WHERE b.job_operation_id = o.id)
                     AS booked
            FROM job_operations o JOIN works_orders j ON j.wo_no = o.wo_no
            WHERE o.id = ANY (${ids}::int[])
            ORDER BY o.id
            ${sql.literal(LOCK_STEPS)}
          `.pipe(readUndoSteps);
        const byId = new Map(now.map((s) => [s.id, s]));
        const moved = [];
        for (const step of input.steps) {
          const op = byId.get(step.operationId);
          if (!op) return yield* notFound("JobOperation", step.operationId);
          yield* requireOpen({ woNo: op.woNo, status: jobStatus.get(op.woNo)! });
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
        return input.steps.length;
      }, atomic(sql));

      /** Hours planned against hours booked, by planning line and day. */
      const planHours = Effect.fn("WorksOrderRepo.planHours")(function* (input: PlanHoursInput) {
        const span = daysBetween(input.from, input.to);
        if (span < 0) return yield* invalid("The first date is after the last date");
        if (span > 31) return yield* invalid("at most 31 days at once");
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
        `.pipe(readPlanHours);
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
        // Oldest first, then by job and step, whatever the machine.
        return rows.toSorted(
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
          return yield* invalid("move the arrears to the plan date or later");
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
          `.pipe(readArrearsSteps);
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
          return { ids: rows.map((r) => r.id), undo: yield* saveBoard(board) };
        }).pipe(atomic(sql));
        if (moved.ids.length === 0) return { moved: [], undo: [] };
        const rows = yield* scheduledRows([sql`o.id IN ${sql.in(moved.ids)}`]);
        return { moved: rows, undo: moved.undo };
      });

      /** A machine's outstanding operations planned on or before a day, arrears included. */
      const machineJobs = Effect.fn("WorksOrderRepo.machineJobs")(function* (
        input: MachineJobsInput,
      ) {
        if (!(yield* isMachine(input.machineCode))) {
          return yield* notFound("Machine", input.machineCode);
        }
        // Not ticked and not fully booked, planned on or before the day: arrears stay on it.
        return yield* sql`
          SELECT ${sql.literal(BOARD_STEP_COLUMNS)}, ${sql.literal(JOB_COLUMNS)},
                 coalesce(v.customer_ref, '') AS "customerRef",
                 coalesce(l.quantity, w.quantity)::float8 AS "orderQty",
                 ${sql.literal(LOADED_QTY)} AS "loadedQty", ${sql.literal(BOOKABLE)} AS bookable,
                 ${sql.literal(JOB_RAISED_ON)} AS "raisedOn"
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          WHERE o.machine_code = ${input.machineCode}
            AND o.planned_on <= ${input.through}::date
            AND o.completed_at IS NULL AND o.booked_qty < o.planned_qty
            AND w.status IN ('open', 'in_progress') AND ${sql.literal(IN_HOUSE)}
          ORDER BY o.planned_on, o.sequence_on_day NULLS LAST, o.wo_no, o.seq
        `.pipe(readMachineJobs);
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
        `.pipe(readCompletionChecks);
        return row ?? { boardMissing: false, nothingBooked: false };
      });
      const completeOperation = Effect.fn("WorksOrderRepo.completeOperation")(function* (
        input: CompleteOperationInput,
      ) {
        const op = yield* lockOperation(input.operationId);
        if (op.status === "cancelled") yield* requireOpen(op);
        if (!(input.complete ?? true)) {
          if (op.status === "complete") {
            return yield* opState(op.id, "the job is complete: reopen it first");
          }
          yield* sql`UPDATE job_operations SET completed_at = NULL WHERE id = ${op.id}`;
          return;
        }
        if (op.isKit && !op.outside && op.status !== "complete") {
          // Assembling books the steps as a crew and puts the kits in stock.
          return yield* opState(op.id, "a kit job's steps are completed with assembleKits");
        }
        yield* requireNoTimer(sql, { woNo: op.woNo, operationId: op.id });
        // Ticking the last operation complete completes the job, as booking it complete does
        // (questionnaire P8), the order line left to staff. A kit job is complete once its kits
        // are in stock.
        const completesJob = op.last && !op.isKit;
        // Nothing can be made before the board is issued; a job completed without it cannot
        // take it after, so that takes a reason on the job's Complete.
        if (
          completesJob &&
          op.status !== "complete" &&
          (yield* completionProblems(op.woNo)).boardMissing
        ) {
          return yield* opState(
            op.id,
            "the job's board has not been issued: issue it, or complete the job and say why",
          );
        }
        yield* sql`
          UPDATE job_operations SET completed_at = coalesce(completed_at, now())
          WHERE id = ${op.id}
        `;
        if (completesJob) {
          yield* completeJob(sql, op.woNo);
          yield* freeJobOvers(sql, ledger, op.woNo);
        }
      }, savedStep);

      /**
       * Completes the job. Stock on an order's job beyond what its line still has to despatch
       * (call-offs included) is left over: it goes to waste or to free stock, and a line with
       * nothing left to despatch closes (go-live questionnaire P11). A line still owed stock
       * stays open and keeps it.
       */
      const complete = Effect.fn("WorksOrderRepo.complete")(
        function* (input: CompleteWorksOrderInput) {
          const { woNo } = input;
          // The order line first, as a despatch or an amendment locks it before the rest.
          const [line] = yield* sql`
            SELECT l.status, ${sql.literal(LINE_OUTSTANDING)}::float8 AS outstanding,
                   l.status = 'complete' AND l.despatched_qty < l.quantity AS short
            FROM sales_order_lines l
            WHERE l.id = (SELECT sales_order_line_id FROM works_orders WHERE wo_no = ${woNo})
            FOR UPDATE
          `.pipe(readOrderLineLocks);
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
            return yield* invalid(
              `job ${woNo} cannot be completed yet: ${problems.join(" and ")}. Give a reason to complete it anyway`,
            );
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
                `.pipe(readOnHand);
          // What the order line still needs stays on the pallets; the rest is left over. It
          // comes off the newest pallets, as despatches take the oldest first.
          let leftover =
            onHand.reduce((sum, p) => sum + cents(p.quantity), 0) - cents(line?.outstanding ?? 0);
          if (leftover > 0) {
            if (input.leftover === undefined) {
              return yield* invalid(
                `job ${woNo} has ${leftover / 100} on hand that its order does not need: say whether it goes to waste or to stock`,
              );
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
          `.pipe(readIds);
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
        },
        Effect.catchTag("InsufficientStock", Effect.die),
        savedJob,
      );

      /**
       * Puts a complete job back to work (`reopenJob`). What its completion cleared stays:
       * leftover stock written off or freed, board freed, the order line closed.
       */
      const reopen = Effect.fn("WorksOrderRepo.reopen")(function* (woNo: number) {
        const job = yield* lockJob(woNo);
        if (job.status !== "complete") {
          return yield* jobState(
            woNo,
            job.status === "cancelled" ? "job is cancelled" : "job is not complete",
          );
        }
        yield* reopenJob(sql, woNo);
      }, savedJob);

      /**
       * Cancels a job nothing was done on, freeing its board; board still on order for it is
       * refused with `BoardOnOrder` unless `boardPo` says what to do with it (`settleJobBoard`).
       */
      const cancel = Effect.fn("WorksOrderRepo.cancel")(function* (
        woNo: number,
        boardPo?: CancelLineBoardPo,
      ) {
        const job = yield* lockJob(woNo);
        if (job.status === "cancelled") return;
        yield* requireOpen(job);
        yield* requireNoTimer(sql, { woNo });
        // The jobs split from it hold what they make for the line under this job's number.
        const splits = yield* liveSplits(sql, woNo);
        if (splits.length > 0 && job.salesOrderLineId !== null) {
          return yield* jobState(
            woNo,
            `job ${splits.join(", ")} was split from it: merge or cancel that first`,
          );
        }
        const [done] = yield* sql`
            SELECT ((SELECT count(*) FROM production_bookings b
                     JOIN job_operations o ON o.id = b.job_operation_id WHERE o.wo_no = ${woNo})
                  + (SELECT count(*) FROM material_issues i WHERE i.wo_no = ${woNo})
                  + (SELECT count(*) FROM job_receipts r WHERE r.wo_no = ${woNo}))::float8 AS n,
                   ${sql.literal(OUTWORK_PO_NOS)} AS "outworkPoNos"
            FROM works_orders w WHERE w.wo_no = ${woNo}
          `.pipe(readDone);
        if (done!.n > 0) {
          return yield* jobState(
            woNo,
            "a job with bookings, material issued or stock received cannot be cancelled",
          );
        }
        if (done!.outworkPoNos.length > 0) {
          return yield* jobState(
            woNo,
            `the job is with a supplier on PO ${done!.outworkPoNos.join(", ")}: cancel its line on the PO first`,
          );
        }
        // Board held for the job goes back to free stock; board on order is cancelled or kept.
        yield* settleJobBoard(sql, ledger, {
          woNo,
          boardPo,
          reference: `WO ${woNo} cancelled`,
        });
        yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${woNo}`;
      }, savedJob);

      return {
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
      };
    }),
  },
) {
  static readonly layer = Layer.effect(WorksOrderRepo, WorksOrderRepo.make).pipe(
    Layer.provide(PlanSuggestions.layer),
  );
}
