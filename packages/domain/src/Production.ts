import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { BoardCombination } from "./BoardCombination.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  Code,
  correcting,
  FlagIds,
  FollowFilters,
  InsufficientStock,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  PieceCount,
  Positive,
  PositiveInt,
  PrintedAddress,
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { BoardOveragePct } from "./Company.ts";
import { MachineCode } from "./Estimating.ts";
import { ItemGap } from "./ItemGaps.ts";
import { ItemNo } from "./ItemNumber.ts";
import { JobBoard, JobBoardState } from "./JobBoard.ts";
import { docketTypes } from "./literals.ts";
import { OrderDateMove } from "./OrderDates.ts";
import { SpecPartition } from "./PartitionPieces.ts";
import { BoardOnOrder, CancelLineBoardPo } from "./SalesOrder.ts";
import { JobSample, SpecRouteOpInput, SpecRoutePiece } from "./Spec.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Works orders (jobs) with their routing of operations, planning per machine and day, production
 * bookings and material issued. A routing holds machine operations only, each run in-house or done
 * outside by a supplier (Outwork.ts). Board goes to the job with `issueMaterial`; finished goods
 * come off it with `bookToStock`, onto pallets allocated to the job (docs/departures.md, "Routing
 * holds machine steps only"). Every job, for an order line or for stock, takes the next number of
 * one series (10001, 10002, ...); those brought over from OrderlineBOX keep theirs (300052,
 * 30005202).
 */

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** A machine code, or "outwork" for a job whose current step a supplier does. */
export const CurrentMachineFilter = Schema.Union([MachineCode, Schema.Literal("outwork")]);

export const WorksOrderStatus = Schema.Literals(["open", "in_progress", "complete", "cancelled"]);
export type WorksOrderStatus = typeof WorksOrderStatus.Type;

/**
 * - `current`: nothing has to run before it: the job's first step not done. On a laminated box the
 * sleeve and the outer each have one until they meet. - `started`: work was booked or timed on it
 * although a step before it is not finished. - `later`: it waits for the step before it. - `done`:
 * ticked complete, or its planned quantity all booked, scrap included.
 */
export const JobStepState = Schema.Literals(["current", "started", "later", "done"]);

export class JobStep extends Schema.Class<JobStep>("JobStep")({
  no: PositiveInt,
  of: PositiveInt,
  state: JobStepState,
  /** The nearest step not done that has to run before it; "outwork" when a supplier does it. */
  waitsFor: Schema.NullOr(Schema.Struct({ no: PositiveInt, machineCode: Schema.String })),
}) {}

export class JobOperation extends Schema.Class<JobOperation>("JobOperation")({
  id: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: NonNegativeInt,
  /** Blanks an hour. */
  runSpeed: Schema.Number,
  operators: NonNegativeInt,
  plannedQty: Schema.Number,
  plannedOn: Schema.NullOr(IsoDate),
  /** Within the machine's day. */
  sequenceOnDay: Schema.NullOr(Schema.Int),
  /** Not moved by cascades. */
  dateLocked: Schema.Boolean,
  bookedQty: Schema.Number,
  scrappedQty: Schema.Number,
  /** max(planned - booked - scrapped, 0). */
  remainingQty: Schema.Number,
  /**
   * What has reached this step to run: nothing until the job sheet is printed; then the planned
   * quantity on the piece's first step, and the good quantity booked on the step before it on a
   * later one.
   */
  loadedQty: Schema.Number,
  /**
   * OrderlineBOX's "bookable": the job sheet is printed, the job and step are open, the step is
   * ours and not a kit's assembly, and something is loaded on it. Shown, not enforced.
   */
  bookable: Schema.Boolean,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** Crew-hours still to do: setup / 60 + remaining / speed × crew. */
  estimatedHours: Schema.Number,
  bookingCount: NonNegativeInt,
  completedAt: Schema.NullOr(Schema.Date),
  /**
   * Set when a supplier does the step (an `outside_process` code): it is ordered and received on a
   * purchase order (Outwork.ts), never planned or booked. `machineCode` is then where it would run
   * in-house.
   */
  outsideProcessCode: Schema.NullOr(Schema.String),
  outsideProcess: Schema.NullOr(Schema.String),
  /** Assembly, stripping, ...: booked by crew, without hours. */
  handWork: Schema.Boolean,
  step: Schema.optionalKey(JobStep),
}) {}

const StepRef = {
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
};

export class ProductionBooking extends Schema.Class<ProductionBooking>("ProductionBooking")({
  id: RowId,
  ...StepRef,
  operationCode: Schema.NullOr(Schema.String),
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** A stock-adjustment reason, from before the downtime and waste lists. */
  reasonCode: Schema.NullOr(Schema.String),
  /** Why the machine stood (`downtime_reason`). */
  downtimeReasonCode: Schema.NullOr(Schema.String),
  /** Why sheets were scrapped (`waste_reason`). */
  wasteReasonCode: Schema.NullOr(Schema.String),
  /**
   * Who ran it, or led the crew. Null only on corrections, on what reconciling a job books, and on
   * bookings from before every one named somebody.
   */
  operatorCode: Schema.NullOr(Schema.String),
  /** As said on the tablet: a record, not in the hours or cost. */
  helperNames: Schema.Array(Schema.String),
  /** For hand work. */
  crewSize: Schema.NullOr(PositiveInt),
  /**
   * On a crew booking, what it is costed at: crew size × good quantity / run speed. Null on others.
   */
  stdLabourHours: Schema.NullOr(Schema.Number),
  bookedAt: Schema.Date,
  notes: Schema.String,
  /** The booking it corrects: its values are deltas. */
  correctsId: Schema.NullOr(RowId),
  /** The name on their account; null on any other booking. */
  correctedBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  idempotencyKey: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

export class JobReceipt extends Schema.Class<JobReceipt>("JobReceipt")({
  id: RowId,
  woNo: Schema.Int,
  quantity: Schema.Number,
  /** Each, as the pallets carry it (the order line's cost price); null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  receivedAt: Schema.Date,
  /** Assembled kits only. */
  operatorCode: Schema.NullOr(Schema.String),
  crewSize: Schema.NullOr(PositiveInt),
  notes: Schema.String,
  /**
   * Why stock went in beyond what the job made, or with nothing made or issued; why a reversal was
   * made. Empty when nobody had to say.
   */
  reason: Schema.String,
  palletIds: Schema.Array(RowId),
  /** Set on a reversal (negative quantity). */
  reversalOf: Schema.NullOr(RowId),
  /** By a later reversal. */
  reversed: Schema.Boolean,
  /** Set on an amendment, whose quantity is the change. */
  amendsId: Schema.NullOr(RowId),
  /** With its amendments; an amendment's own change on an amendment. */
  netQuantity: Schema.Number,
  idempotencyKey: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

export class MaterialIssue extends Schema.Class<MaterialIssue>("MaterialIssue")({
  id: RowId,
  woNo: Schema.Int,
  palletId: RowId,
  partId: RowId,
  partNo: Schema.String,
  /** Negative on a return. */
  quantity: Schema.Number,
  /** The pallet's; null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  issuedAt: Schema.Date,
  /** Set on a return. */
  reversalOf: Schema.NullOr(RowId),
  /** Issued less returned. */
  returnableQty: Schema.Number,
  /** On record only: stock moves by `quantity`. */
  damagedQty: Schema.Number,
  /** Sheets the pallet was short. On record only. */
  shortQty: Schema.Number,
  notes: Schema.String,
  /** It stands in for the board the job's spec names. */
  substitute: Schema.Boolean,
  /**
   * Board, rolls and trim: the PO it came from (on the supplier's load tag; for trim, the PO the
   * sheets were first bought on). Null when not known.
   */
  poRef: Schema.NullOr(Schema.String),
  /** Issued at $0. */
  trim: Schema.Boolean,
  /** Board sheets or trim, traced by PO. */
  isBoard: Schema.Boolean,
  /** EAC (sheets, for board), LB for a roll, LTR for most inks. */
  unitCode: Schema.String,
}) {}

export const LeftoverDisposition = Schema.Literals(["waste", "stock"]);
export type LeftoverDisposition = typeof LeftoverDisposition.Type;

/**
 * Finished stock still on a job when it was completed with its order line closed: written off (its
 * cost charged to the order) or released to free stock.
 */
export class JobLeftover extends Schema.Class<JobLeftover>("JobLeftover")({
  id: RowId,
  palletId: RowId,
  partNo: Schema.String,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  disposition: LeftoverDisposition,
  createdAt: Schema.Date,
}) {}

/** Finished stock the job produced. */
export class WorksOrderPallet extends Schema.Class<WorksOrderPallet>("WorksOrderPallet")({
  palletId: RowId,
  partNo: Schema.String,
  producedQty: Schema.Number,
  quantity: Schema.Number,
  /** On a BOL or a manual invoice that stands. */
  shipped: Schema.Boolean,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** What it waits for. */
export const JobHoldReason = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(300));

/**
 * No timer is started on the job until the office releases it. Its plan stays, and so does what is
 * booked. Only an open or in-progress job is on hold.
 */
export class JobHold extends Schema.Class<JobHold>("JobHold")({
  reason: Schema.String,
  /** Null when that user is gone. */
  heldBy: Schema.NullOr(Schema.String),
  heldOn: IsoDate,
}) {}

/** Shown on the job and in planning; it stops nothing. */
export class JobCadReady extends Schema.Class<JobCadReady>("JobCadReady")({
  readyBy: Schema.NullOr(Schema.String),
  readyOn: IsoDate,
}) {}

const jobMarks = {
  /** Null (or absent) when it is not on hold. */
  hold: Schema.optionalKey(Schema.NullOr(JobHold)),
  /** Null (or absent) when its CAD is not marked ready. */
  cadReady: Schema.optionalKey(Schema.NullOr(JobCadReady)),
  /** Its order line is, its kit is, or it was marked itself. */
  rush: Schema.optionalKey(Schema.Boolean),
};

/**
 * What a redo job makes again: goods sent back, or those of a complaint that links the job, or its
 * order, as the redo.
 */
export class JobRedo extends Schema.Class<JobRedo>("JobRedo")({
  source: Schema.Literals(["return", "complaint"]),
  sourceNo: Schema.Int,
  /** A return's code (`CustomerReturnReason`); a complaint's in words. */
  reason: Schema.String,
  /** Null for a complaint, which names none. */
  originalWoNo: Schema.NullOr(Schema.Int),
}) {}

const WorksOrderSummaryFields = {
  woNo: Schema.Int,
  /** Null for a stock job and a sample's. */
  salesOrderLineId: Schema.NullOr(RowId),
  /** Null for every other job. Its boxes never go into stock. */
  sample: Schema.NullOr(JobSample),
  ...jobMarks,
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  /** The spec's; empty with none. */
  customerRef: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  flagIds: Schema.optionalKey(FlagIds),
  description: Schema.String,
  quantity: Schema.Number,
  dueOn: IsoDate,
  status: WorksOrderStatus,
  /** Not finished, but its order line has nothing left to ship: only completing it is left. */
  shippedInFull: Schema.optionalKey(Schema.Boolean),
  /** With `shippedInFull`: the line was closed before all of it shipped. */
  orderClosedShort: Schema.optionalKey(Schema.Boolean),
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  completedAt: Schema.NullOr(Schema.Date),
  /** Of the first operation not done (`JobStep`); "outwork" when a supplier does it. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** The earliest of its incomplete operations. */
  plannedOn: Schema.NullOr(IsoDate),
  /** Net of reversals. */
  bookedToStockQty: Schema.Number,
  /** Good quantity booked on its last operation. 0 with no route. */
  madeQty: Schema.Number,
  /** Net of returns; every part but ink, which is weighed. */
  issuedQty: Schema.Number,
  /** The kit job it makes a component for. */
  kitWoNo: Schema.NullOr(Schema.Int),
  /** Null for a kit made for stock. */
  kitOrderNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
};

export class WorksOrderSummary extends Schema.Class<WorksOrderSummary>("WorksOrderSummary")(
  WorksOrderSummaryFields,
) {}

/**
 * Finished stock goes in at the cost price plus, for each box, its sheets times what the board
 * issued cost a sheet less the planned cost (docs/departures.md, "Board issued costs the job").
 */
export class JobBoardCosting extends Schema.Class<JobBoardCosting>("JobBoardCosting")({
  /**
   * No overs, and the outer board only on a laminated job: the stock sheets a board decision chose
   * for it, and the item's own board for what they leave.
   */
  plannedSheets: Schema.Number,
  /** On average; null when not known. */
  plannedSheetCost: Schema.NullOr(Schema.Number),
  /**
   * The stock sheet's register cost, or what the spec's own board issued to the job, its own board
   * held for the job, or the stock sheets a board decision chose cost.
   */
  plannedFrom: Schema.NullOr(Schema.Literals(["register", "issued", "held", "stock"])),
  /** Net of returns; a laminated job's inner-sleeve board not counted. */
  issuedSheets: Schema.Number,
  /** At its pallets' cost. */
  issuedCost: Schema.Number,
  /** Of `issuedSheets`, from stock with no cost (not trim, which is at $0 on purpose). */
  uncostedSheets: Schema.Number,
  /** The order line's cost price (a component or stock job's own unit cost). */
  baseUnitCost: Schema.Number,
  /** For board issued at a cost other than planned (negative: less). */
  adjustmentEach: Schema.Number,
  /** What finished stock from the job now goes in at, each. */
  stockUnitCost: Schema.Number,
}) {}

/**
 * In Canadian dollars; gross profit is `sales` less a cost (docs/departures.md, "Job margin and
 * gross profit by job").
 */
export const JobMargin = Schema.Struct({
  /** Shipped once the order line is complete; ordered until then. */
  soldQty: Schema.Number,
  /** The order line is complete. */
  shipped: Schema.Boolean,
  /** At the line's price, before tax, charges and freight. */
  sales: Schema.Number,
  /** At the item's quoted cost, kept on the order line. Null when never costed. */
  quotedCost: Schema.NullOr(Schema.Number),
  /** As in `JobCosts`, of the job and any split off it. Null when nothing is recorded yet. */
  actualCost: Schema.NullOr(Schema.Number),
  /** Time booked to them has no labour rate, so it is in `actualCost` at $0.00. */
  noRateMachines: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The job and any split off it are complete. */
  finished: Schema.optionalKey(Schema.Boolean),
});
export type JobMargin = typeof JobMargin.Type;

export class JobCosts extends Schema.Class<JobCosts>("JobCosts")({
  /** Net of returns, at the pallets' cost. */
  material: Schema.Number,
  /**
   * At each work centre's labour rate: crew bookings at their standard labour hours, the others at
   * the hours booked (setup for one person, running for the operation's crew).
   */
  labour: Schema.Number,
  /**
   * With sundries bought for the job, as received at their purchase order price, in Canadian
   * dollars at the order's exchange rate when it has one.
   */
  outwork: Schema.Number,
  /**
   * In Canadian dollars: supplier invoice charges that name the job (duty, a broker's fee), and its
   * share by value of those on its purchase orders.
   */
  landed: Schema.Number,
  /** Null when the job's spec names no board. */
  board: Schema.NullOr(JobBoardCosting),
}) {}

/**
 * Its main blank and how many the job takes, with the sheet and the number out `boardRequiredQty`
 * counts. `boardUse` works out what any other sheet gives.
 */
export const JobBoardLayout = Schema.Struct({
  /** Across the deckle and down the chop; null when the item has none. */
  blankWidth16ths: Schema.NullOr(Schema.Int),
  blankLength16ths: Schema.NullOr(Schema.Int),
  /** It may turn on the sheet (die cut). */
  rotate: Schema.Boolean,
  /** They, not the blank, say how many of a partition another sheet gives. */
  partition: Schema.optionalKey(Schema.NullOr(SpecPartition)),
  /** The job's quantity times the pieces a box takes. */
  blanks: Schema.Number,
  /** The stock sheet decided for it, else the item's. Null when unknown. */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** As the job counts them; null when a decision could not say. */
  numberUp: Schema.NullOr(PositiveInt),
  /** In `boardRequiredQty` but not cut from the main blank (second component, sleeve). */
  otherSheets: NonNegativeInt,
});
export type JobBoardLayout = typeof JobBoardLayout.Type;

export class SetAsideBoard extends Schema.Class<SetAsideBoard>("SetAsideBoard")({
  grnLineId: RowId,
  grnNo: Schema.Int,
  poNo: Schema.Int,
  partNo: Schema.String,
  sheets: Schema.Number,
  /** What came, as the receiver wrote it. It waits for somebody to accept it. */
  note: Schema.String,
}) {}

/** When it is planned after the job is due. */
export const LateFinish = Schema.Struct({
  on: IsoDate,
  machineCode: Schema.NullOr(Schema.String),
  /** Its description; null when it has none. */
  machineName: Schema.NullOr(Schema.String),
});
export type LateFinish = typeof LateFinish.Type;

export class WorksOrder extends Schema.Class<WorksOrder>("WorksOrder")({
  ...WorksOrderSummaryFields,
  /**
   * Its order's date when that is earlier (a job brought over from OrderlineBOX): nothing was made
   * on it before then.
   */
  raisedOn: Schema.optionalKey(IsoDate),
  /**
   * "Job sheet printed 12/18/26 is void: item changed to ZZ100.1"; empty when no copy was voided.
   * It needs a reprint until `jobSheetPrintedAt` is set again. Its item, quantity and order line's
   * instructions void it, splitting or merging the job, a board decision that puts it on stock
   * sheets or takes it off them, and its due date until it starts.
   */
  jobSheetVoidNote: Schema.String,
  /** While the job is open. Absent for staff without `contacts.view`. */
  customerOnStop: Schema.optionalKey(Schema.Boolean),
  /**
   * The order line a new due date would move (`rescheduleDeliveries`); null with none, or with
   * call-offs, each with a date of its own.
   */
  movableLineId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** A delivery of its order line is due later than we first promised. */
  dateMove: Schema.optionalKey(Schema.NullOr(OrderDateMove)),
  /**
   * What the order line takes now, when this job still makes what it took before (a started job is
   * not resized with its line); null when the two agree.
   */
  orderLineQtyNow: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /** By `splitWorksOrder`. */
  splitFrom: Schema.NullOr(Schema.Int),
  /** Null (or absent) for a job that is no redo. */
  redoFor: Schema.optionalKey(Schema.NullOr(JobRedo)),
  /** Cancelled ones left out. */
  splitJobs: Schema.Array(Schema.Int),
  /** By `mergeWorksOrders`, which cancelled it. */
  mergedInto: Schema.NullOr(Schema.Int),
  /** The board sheet; null when the spec does not say. */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** The box's, for the machines' panel limits; null when it is not a box with depth. */
  panelLength16ths: Schema.NullOr(Schema.Int),
  panelWidth16ths: Schema.NullOr(Schema.Int),
  /** Blanks on a sheet, across the deckle times along the chop (1 without a spec). */
  numberUp: PositiveInt,
  /**
   * Laid out on the sheet without trim (blank times number out), for a machine's non-die-cut trim;
   * null when the spec has no blank.
   */
  blanksWidth16ths: Schema.NullOr(Schema.Int),
  blanksLength16ths: Schema.NullOr(Schema.Int),
  /** For the knives a machine sets (1 without a spec). */
  numberOutDeckle: PositiveInt,
  /** Slotter scores on the blank, for the tools a machine sets. */
  crossScoreLines: NonNegativeInt,
  /** Of those, scored from the other side. */
  reverseScoreLines: NonNegativeInt,
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /** The sample request's, as they are now. */
  sampleNotes: Schema.String,
  /**
   * Board that came for the job but is not what was ordered (another size or grade), by receipt
   * line: it does not count for the job until `acceptReceivedBoard`.
   */
  setAsideBoard: Schema.Array(SetAsideBoard),
  /** Null when it is in time. */
  lateFinish: Schema.optionalKey(Schema.NullOr(LateFinish)),
  operations: Schema.Array(JobOperation),
  bookings: Schema.Array(ProductionBooking),
  materialIssues: Schema.Array(MaterialIssue),
  receipts: Schema.Array(JobReceipt),
  pallets: Schema.Array(WorksOrderPallet),
  leftovers: Schema.Array(JobLeftover),
  /**
   * The job's spec names a board, so production cannot be booked until some is issued. False for
   * bought-in and labour-only jobs, and for those brought over from OrderlineBOX (their board was
   * issued there).
   */
  needsBoard: Schema.Boolean,
  /** The stock sheet the spec names. */
  boardPartId: Schema.NullOr(RowId),
  /** From the spec; 0 when it does not say. */
  palletQty: NonNegativeInt,
  /** From the spec. */
  palletTypeCode: Schema.NullOr(Schema.String),
  /** With rolls, net of returns. */
  boardIssuedQty: Schema.Number,
  /**
   * When a booking said all the job's board has been used
   * (`BookProductionInput.materialIssueComplete`): none shows as still to issue.
   */
  boardIssueCompletedAt: Schema.NullOr(Schema.Date),
  /**
   * The quantity (times pieces per box) over the number up, rounded up, with no overs, plus the
   * second component's sheets and one inner-sleeve sheet a box on a laminated job. Null when the
   * job needs no board. Still to issue is this less `boardIssuedQty`.
   */
  boardRequiredQty: Schema.NullOr(NonNegativeInt),
  /**
   * Of `boardRequiredQty`, sheets of the job's own board ordered because the stock sheets a board
   * decision chose make too few. They get no overage.
   */
  boardRestQty: NonNegativeInt,
  /**
   * The standard overage stock sheets are issued with (Setup > Company). Null when the job's board
   * is bought for it, at the sheets it needs, or it needs none.
   */
  stockBoardOveragePct: Schema.NullOr(Schema.Number),
  /**
   * What whoever last issued its board chose, else the standard. 0 for board that is not stock
   * board.
   */
  boardOveragePct: Schema.Number,
  /**
   * `boardRequiredQty` with `boardOveragePct` on what comes from stock (`boardToIssue`). Null when
   * the job needs no board. Issued beyond this is over.
   */
  boardTargetQty: Schema.NullOr(NonNegativeInt),
  /** For `boardUse`. Null when the job needs no board. */
  boardLayout: Schema.NullOr(JobBoardLayout),
  /** On pallets allocated to the job. */
  onHandQty: Schema.Number,
  /** Null for a stock job. */
  orderLineStatus: Schema.NullOr(Schema.String),
  /** Still to despatch, call-offs included (0 once closed). */
  orderLineOutstandingQty: Schema.Number,
  /** Null without `costs.view`. */
  costs: Schema.NullOr(JobCosts),
  /**
   * Null for a job with no sale of its own (stock, a sample, a kit's component, a make-only line),
   * and for staff who may not see both selling prices and costs.
   */
  margin: Schema.optionalKey(Schema.NullOr(JobMargin)),
  /**
   * On hand beyond what the order line still has to despatch: what completing or closing out the
   * job clears. 0 for a stock job.
   */
  leftoverQty: Schema.Number,
  /**
   * Why it was completed with its board not issued or nothing booked; empty when it was not (or
   * once it is reopened).
   */
  completionReason: Schema.String,
  /**
   * No production or time, no outwork back, no finished stock. Completing it then needs a reason,
   * as it does when its board was never issued. False for a job brought over from OrderlineBOX.
   */
  nothingBooked: Schema.Boolean,
  /**
   * Board and roll on pallets held for the job. Completing it by hand puts it back to free stock.
   */
  heldBoardQty: Schema.Number,
  /** Not cancelled, oldest first; none for a stock job. */
  despatches: Schema.Array(
    Schema.Struct({ despatchNo: Schema.Int, despatchDate: IsoDate, quantity: Schema.Number }),
  ),
}) {}

/**
 * A box (slotted or folded), a laminated job, a labour (hand work) job, a pad or die-cut sheet, and
 * a partition. `getJobSheet` picks one from the spec and route; the print page can switch it.
 */
export const DocketType = Schema.Literals(docketTypes);
export type DocketType = typeof DocketType.Type;

export class JobSheetOperation extends Schema.Class<JobSheetOperation>("JobSheetOperation")({
  seq: Schema.Int,
  machineCode: Schema.String,
  machineDescription: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  operationDescription: Schema.String,
  plannedOn: Schema.NullOr(IsoDate),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  setupMinutes: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: Schema.Number,
  operators: NonNegativeInt,
  estimatedHours: Schema.Number,
  completedAt: Schema.NullOr(Schema.Date),
  outsideProcess: Schema.NullOr(Schema.String),
  /** The outer box, or a laminated box's inner sleeve. */
  piece: SpecRoutePiece,
}) {}

/**
 * What the job's board is bought as, when it holds more than one press sheet or has extra trim for
 * cutting down (Trello card 101).
 */
export const JobSheetOrderSheet = Schema.Struct({
  sheetDeckle16ths: Sixteenths,
  sheetChop16ths: Sixteenths,
  /** Press sheets on one order sheet. */
  across: PositiveInt,
  along: PositiveInt,
  /** No overs: press sheets over across × along. */
  sheets: NonNegativeInt,
});

/** The board the job runs on. */
export class JobSheetBoard extends Schema.Class<JobSheetBoard>("JobSheetBoard")({
  /** `stock`: a stocked board sheet; `mill`: a grade bought for the job. */
  source: Schema.Literals(["stock", "mill"]),
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** The stock part, e.g. "ECT 32 C-0244x1004". */
  partNo: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /**
   * The press sheet (what the machine runs): the one recorded on the item, the stock sheet, or
   * blank × number out plus trim. 0 = unknown.
   */
  sheetDeckle16ths: Sixteenths,
  sheetChop16ths: Sixteenths,
  /** Number out deckle × chop. */
  numberUp: PositiveInt,
  /** Press sheets: ceil(quantity × pieces per box / numberUp), no overs. */
  sheetsRequired: NonNegativeInt,
  /** Absent when the board is bought as the press sheet. */
  orderSheet: Schema.optionalKey(JobSheetOrderSheet),
  /**
   * The item's own board for what the stock sheets decided for the job don't make, as Board to
   * order lists it.
   */
  rest: Schema.optionalKey(
    Schema.Struct({
      sheets: NonNegativeInt,
      sheetDeckle16ths: Sixteenths,
      sheetChop16ths: Sixteenths,
      /** Blanks out of one of those sheets. */
      numberUp: PositiveInt,
      grade: Schema.String,
      fluteCode: Schema.NullOr(Schema.String),
    }),
  ),
  /** Of one press sheet. */
  sheetFt2: Schema.Number,
  /** Of the order sheets when there is one, else the press sheets. */
  totalFt2: Schema.Number,
  /**
   * `boardMsf` of the sheets required, to three places, as Board to order and the board PO count
   * them.
   */
  msf: Schema.Number,
  /** To check the board received against: the item's own, else the grade's. */
  boardCombination: Schema.NullOr(BoardCombination),
}) {}

export class JobSheetBoardOrder extends Schema.Class<JobSheetBoardOrder>("JobSheetBoardOrder")({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** When the line is for a board part. */
  sheetDeckle16ths: Schema.NullOr(Sixteenths),
  sheetChop16ths: Schema.NullOr(Sixteenths),
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  status: Schema.String,
}) {}

/**
 * A supplier makes or ships the job's goods: a step done outside (`outwork`) or the whole item
 * bought in (`whole_item`). Supplier pallet labels name it.
 */
export class JobSheetSupplierOrder extends Schema.Class<JobSheetSupplierOrder>(
  "JobSheetSupplierOrder",
)({
  poNo: Schema.Int,
  kind: Schema.Literals(["outwork", "whole_item"]),
  supplierCode: Schema.String,
  supplierName: Schema.String,
  description: Schema.String,
}) {}

export class JobSheetDocument extends Schema.Class<JobSheetDocument>("JobSheetDocument")({
  reference: Schema.String,
  url: Schema.String,
  notes: Schema.String,
}) {}

/** As the kit's job sheet lists it. */
export const JobSheetKitComponent = Schema.Struct({
  partNo: Schema.String,
  description: Schema.String,
  qtyPerKit: Schema.Number,
  /** For every kit the job makes. */
  requiredQty: Schema.Number,
  boughtIn: Schema.Boolean,
  /** Making it for this kit. */
  woNos: Schema.Array(Schema.Int),
  /** Buying it for this kit. */
  poNos: Schema.Array(Schema.Int),
  /** Held for the kit now. */
  onHandQty: Schema.Number,
  locations: Schema.Array(Schema.String),
});
export type JobSheetKitComponent = typeof JobSheetKitComponent.Type;

export class JobSheet extends Schema.Class<JobSheet>("JobSheet")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  docketType: DocketType,
  /**
   * The quantity of the style's first component: 2 for a two-piece box (two half-blanks make one
   * box), else 1.
   */
  piecesPerBox: PositiveInt,
  /**
   * The style's second component (OrderlineBOX `dimwidth2`, `dimlength2`, `nodecal2`, `nochop2`),
   * with the sheet its number out makes (no trim) and the sheets the job needs of it. Null for a
   * one-component box, or when the spec doesn't record that blank.
   */
  secondComponent: Schema.NullOr(
    Schema.Struct({
      blankWidth16ths: Sixteenths,
      blankLength16ths: Sixteenths,
      numberOutDeckle: PositiveInt,
      numberOutChop: PositiveInt,
      piecesPerBox: PositiveInt,
      sheetDeckle16ths: Sixteenths,
      sheetChop16ths: Sixteenths,
      sheetsRequired: NonNegativeInt,
      /** `boardMsf` of those sheets, to three places. */
      msf: Schema.Number,
    }),
  ),
  /** The docket lists each piece and the sheets it is cut from (Trello card 121). */
  partition: Schema.NullOr(SpecPartition),
  quantity: Schema.Number,
  dueOn: IsoDate,
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  /** `WorksOrder.jobSheetVoidNote`. */
  jobSheetVoidNote: Schema.String,
  createdAt: Schema.Date,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  orderDate: Schema.NullOr(IsoDate),
  /** The line's, or the order's. */
  customerPo: Schema.String,
  deliveryRef: Schema.String,
  orderInstructions: Schema.String,
  /**
   * The order line's flags, printed at the top of the sheet: exactly the quantity ordered,
   * disposable pallets, V on flats.
   */
  exactQty: Schema.Boolean,
  disposablePallets: Schema.Boolean,
  vOnFlats: Schema.Boolean,
  rush: Schema.optionalKey(Schema.Boolean),
  /** In the kit's order; empty for any other job. */
  kitComponents: Schema.optionalKey(Schema.Array(JobSheetKitComponent)),
  kitOf: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        woNo: Schema.Int,
        partNo: Schema.String,
        description: Schema.String,
        /** That the kit job makes. */
        quantity: Schema.Number,
        dueOn: IsoDate,
        /** Null for a kit made for stock. */
        orderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
        lineNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      }),
    ),
  ),
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  invoiceAddress: Schema.NullOr(PrintedAddress),
  /** The order's, else the spec's; null means the invoice address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  customerRef: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  styleDescription: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** The same as `fluteCode`, or the sheet says so (`fluteMismatch`); null when not corrugated. */
  styleFluteCode: Schema.NullOr(Schema.String),
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  joint: Schema.String,
  closure: Schema.String,
  glueFlap16ths: Sixteenths,
  blankWidth16ths: Sixteenths,
  blankLength16ths: Sixteenths,
  numberOutDeckle: Schema.Int,
  numberOutChop: Schema.Int,
  millScores16ths: Schema.Array(Sixteenths),
  crossScores16ths: Schema.Array(Sixteenths),
  dieCut: Schema.Boolean,
  dieRef: Schema.String,
  /**
   * False when every step of the job is here and none is on a machine set up as a die cutter.
   * Absent when the item is not die cut.
   */
  dieCutStep: Schema.optionalKey(Schema.Boolean),
  /**
   * With `dieCutStep` false, the route's machines with nothing filled in for what they can do
   * (Setup, Machines): one of them may die cut.
   */
  dieCutUnknown: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * The die's finished size on the item (every piece it cuts, edge to edge, without the trim) and
   * the number out it cuts. Null when the item has none. The job may run another number out when
   * its board was moved to a stock sheet.
   */
  die: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        width16ths: Sixteenths,
        length16ths: Sixteenths,
        numberOutDeckle: PositiveInt,
        numberOutChop: PositiveInt,
      }),
    ),
  ),
  dieLocation: Schema.NullOr(Schema.String),
  printed: Schema.Boolean,
  printMethod: Schema.NullOr(Schema.String),
  printRef: Schema.String,
  plateLocation: Schema.NullOr(Schema.String),
  /**
   * The register's die and plate set the item names (not retired), whose files the shop floor opens
   * with the job's.
   */
  dieToolingId: Schema.optionalKey(Schema.NullOr(RowId)),
  plateToolingId: Schema.optionalKey(Schema.NullOr(RowId)),
  versionCreatedAt: Schema.optionalKey(Schema.NullOr(Schema.Date)),
  /** Printed with their names. */
  flagIds: Schema.optionalKey(FlagIds),
  colours: Schema.Array(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  palletTypeDescription: Schema.String,
  palletQty: NonNegativeInt,
  bundled: Schema.Boolean,
  bundleQty: NonNegativeInt,
  /**
   * From the spec: the quantity per pallet is the customer's and fixed, labels and straps per
   * pallet (0 when not said), the tallest a pallet may be (0 for no limit).
   */
  packing: Schema.Struct({
    palletQtyFixed: Schema.Boolean,
    labelsPerPallet: NonNegativeInt,
    straps: NonNegativeInt,
    maxPalletHeight16ths: Sixteenths,
    overhang: Schema.Boolean,
    shrinkWrap: Schema.Boolean,
    shroud: Schema.Literals(["none", "base", "top", "both"]),
  }),
  handHoles: Schema.Literals(["none", "full_cut", "cut_and_creased", "slits"]),
  /**
   * What the item has no record of. Without its `pieces`, `board` counts no sheets for a partition
   * unless a board decision chose them.
   */
  gaps: Schema.Array(ItemGap),
  board: Schema.NullOr(JobSheetBoard),
  /** `WorksOrder.boardOveragePct`, on top of `board.sheetsRequired`. */
  boardOveragePct: Schema.Number,
  boardOrders: Schema.Array(JobSheetBoardOrder),
  /** Not for its board. */
  supplierOrders: Schema.Array(JobSheetSupplierOrder),
  /**
   * A laminated box's, with its own blank and cross scores when the spec gives it a size of its own
   * (0 and empty when they are the outer's: `innerSleeveOf`).
   */
  innerSleeve: Schema.NullOr(
    Schema.Struct({
      board: Schema.NullOr(JobSheetBoard),
      blankWidth16ths: Schema.Int,
      blankLength16ths: Schema.Int,
      crossScores16ths: Schema.Array(Schema.Int),
      /** Glued in one box. */
      piecesPerBox: Schema.Int,
    }),
  ),
  /** Board and material, net of returns (not ink). */
  issuedQty: Schema.Number,
  operations: Schema.Array(JobSheetOperation),
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /** Null and empty for other jobs. */
  sample: Schema.NullOr(JobSample),
  sampleNotes: Schema.String,
  pallets: Schema.Array(WorksOrderPallet),
  /** Marked "remind on job sheet" (PCKt001g), oldest first. */
  documents: Schema.Array(JobSheetDocument),
}) {}

/**
 * A job made for a sales order line, as the order's Lines panel shows it: the line's own, and for a
 * kit line also its components' (`kitWoNo` set). Anyone who can see the order can read it.
 */
export class OrderLineJob extends Schema.Class<OrderLineJob>("OrderLineJob")({
  woNo: Schema.Int,
  salesOrderLineId: RowId,
  /** The kit job it makes a component for. */
  kitWoNo: Schema.NullOr(Schema.Int),
  /** The line's own job it was split off. */
  splitFrom: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  status: WorksOrderStatus,
  quantity: Schema.Number,
  dueOn: IsoDate,
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  /** Of the first step not done; "outwork" when a supplier does it; null when none is left. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Its description; null for outwork, no step, or a machine with none. */
  nextMachineName: Schema.NullOr(Schema.String),
  /** Work is booked on it, a timer is on it, or it is out at the supplier. */
  nextStarted: Schema.Boolean,
  hasRoute: Schema.Boolean,
  /** No route on purpose: a piece bought cut to size, ready for the next job. */
  boughtToSize: Schema.Boolean,
  madeQty: Schema.Number,
  bookedToStockQty: Schema.Number,
  /** `jobBoardStatus`. */
  boardState: JobBoardState,
  /** The earliest still on order. */
  boardDueOn: Schema.NullOr(IsoDate),
  /** When the last of the board is expected, if that is after the order line is due. */
  boardAfterLineDue: Schema.NullOr(IsoDate),
  /** Null when it is in time. */
  lateFinish: Schema.optionalKey(Schema.NullOr(LateFinish)),
  /**
   * The machine of the job's last step is closed on its due date (the plant, for a job with no step
   * of ours), by the calendar planning goes by.
   */
  dueClosed: Schema.optionalKey(Schema.NullOr(Schema.Literals(["closed", "holiday"]))),
  /** When the plant itself works that day. */
  dueClosedMachine: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Whatever became of the job. */
  orderShipped: Schema.optionalKey(Schema.Boolean),
}) {}

const stepMarks = {
  step: Schema.optionalKey(JobStep),
  /** The sample the job makes; null (or absent) for every other job. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  ...jobMarks,
};

/** What the planning board shows of an operation's job. */
const boardJobFields = {
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** While the job is open. Absent for staff without `contacts.view`. */
  customerOnStop: Schema.optionalKey(Schema.Boolean),
  partNo: Schema.String,
  description: Schema.String,
  /**
   * The job's previous operation still to do, which should run first: null when there is none, or
   * no date yet. For a step done outside, "outwork" and the day it is due back.
   */
  previousMachineCode: Schema.NullOr(Schema.String),
  previousPlannedOn: Schema.NullOr(IsoDate),
  ...stepMarks,
  /** It makes goods again: raised from a return, or linked to a complaint as its redo. */
  redo: Schema.optionalKey(Schema.Boolean),
  /** Its order line has shipped in full, so there may be nothing left to make. */
  orderShipped: Schema.optionalKey(Schema.Boolean),
  /**
   * The board sheet: the spec's stock sheet, else its blank times the number out plus trim. Null
   * when the spec does not say.
   */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
};

export class ScheduledOperation extends Schema.Class<ScheduledOperation>("ScheduledOperation")({
  ...StepRef,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: IsoDate,
  sequenceOnDay: Schema.NullOr(Schema.Int),
  dateLocked: Schema.Boolean,
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  /** Still to do; 0 once it is done. */
  estimatedHours: Schema.Number,
  /** For the whole step, whatever is booked on it already. */
  wholeHours: Schema.optionalKey(Schema.Number),
  /** Blanks an hour; 0 when none is set, so its run has no hours. */
  runSpeed: Schema.optionalKey(Schema.Number),
  completedAt: Schema.NullOr(Schema.Date),
  jobStatus: WorksOrderStatus,
  jobDueOn: IsoDate,
  /** Planned after the job's due date. */
  late: Schema.Boolean,
  ...boardJobFields,
  /** The spec's; empty with none. */
  customerRef: Schema.optionalKey(Schema.String),
  /** Null when its spec names no board. */
  board: Schema.optionalKey(Schema.NullOr(JobBoard)),
  /** The job's machines in route order, e.g. "JLP GL1". */
  route: Schema.optionalKey(Schema.String),
  flagIds: Schema.optionalKey(FlagIds),
}) {}

/**
 * In the planning board's drawer: new jobs are planned on their suggested days as they are made, so
 * an operation lands here when it is unplanned, or its job had no route then.
 */
export class UnplannedOperation extends Schema.Class<UnplannedOperation>("UnplannedOperation")({
  ...StepRef,
  operationCode: Schema.NullOr(Schema.String),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  estimatedHours: Schema.Number,
  /** Blanks an hour; 0 when none is set, so its run has no hours. */
  runSpeed: Schema.optionalKey(Schema.Number),
  /** Null when it needs none. */
  board: Schema.optionalKey(Schema.NullOr(JobBoard)),
  jobStatus: WorksOrderStatus,
  jobDueOn: IsoDate,
  jobSheetPrinted: Schema.Boolean,
  ...boardJobFields,
  flagIds: Schema.optionalKey(FlagIds),
}) {}

export class CrewAssignment extends Schema.Class<CrewAssignment>("CrewAssignment")({
  machineCode: Schema.String,
  operatorCode: Schema.String,
  operatorName: Schema.String,
}) {}

export class WeekCrew extends Schema.Class<WeekCrew>("WeekCrew")({
  weekOf: IsoDate,
  assignments: Schema.Array(CrewAssignment),
}) {}

/**
 * For the daily tasks sheet: the planning line they booked work on on the most days in the 13 weeks
 * to a day, else the one they were crewed on for the most weeks in the 26 weeks to it.
 */
export class UsualMachine extends Schema.Class<UsualMachine>("UsualMachine")({
  operatorCode: Schema.String,
  machineCode: Schema.String,
  source: Schema.Literals(["bookings", "crew"]),
}) {}

const SheetText = Schema.String.check(Schema.isMaxLength(2000));
const SheetId = Schema.String.check(Schema.isMaxLength(40));

/** Put on a line by hand from the jobs due soon, as it was then. */
export const DailySheetJob = Schema.Struct({
  id: SheetId,
  woNo: Schema.Int,
  partNo: SheetText,
  dueOn: IsoDate,
  route: SheetText,
  quantity: Schema.Number,
});
export type DailySheetJob = typeof DailySheetJob.Type;

export const DailySheetLine = Schema.Struct({
  id: SheetId,
  machine: SheetText,
  /** Typed by hand; null follows the machine's run order on the day. */
  order: Schema.NullOr(SheetText),
  note: SheetText,
  /** Put on by hand, after its run order. */
  jobs: Schema.optionalKey(Schema.Array(DailySheetJob).check(Schema.isMaxLength(100))),
});
export type DailySheetLine = typeof DailySheetLine.Type;

export const DailySheetPerson = Schema.Struct({
  id: SheetId,
  operator: SheetText,
  /** "Temp 1", or their name once known, rather than one of the staff. */
  temp: Schema.optionalKey(Schema.Boolean),
  lines: Schema.Array(DailySheetLine).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type DailySheetPerson = typeof DailySheetPerson.Type;

/**
 * Temp labour as a count ("2", "2-3"), on sheets kept before temps became rows of their own; the
 * sheet turns these into "Temp 1", "Temp 2", … rows.
 */
export const DailyTempLabour = Schema.Struct({
  id: SheetId,
  machine: SheetText,
  people: SheetText,
  note: SheetText,
});

export const DailyListItem = Schema.Struct({ id: SheetId, text: SheetText });
export type DailyListItem = typeof DailyListItem.Type;

/** As it was last changed. It never changes the plan or the crew. */
export const DailySheet = Schema.Struct({
  people: Schema.Array(DailySheetPerson).check(Schema.isMaxLength(300)),
  temp: Schema.Array(DailyTempLabour).check(Schema.isMaxLength(100)),
  track: Schema.Array(DailyListItem).check(Schema.isMaxLength(200)),
  reminders: Schema.Array(DailyListItem).check(Schema.isMaxLength(200)),
});
export type DailySheet = typeof DailySheet.Type;

export class DailyTasks extends Schema.Class<DailyTasks>("DailyTasks")({
  day: IsoDate,
  /** Until somebody changes the day's sheet. */
  sheet: Schema.NullOr(DailySheet),
  updatedAt: Schema.NullOr(Schema.Date),
  updatedBy: Schema.NullOr(Schema.String),
  /** The latest sheet kept in the two weeks before: a new one starts from it. */
  previous: Schema.NullOr(Schema.Struct({ day: IsoDate, sheet: DailySheet })),
}) {}

export const SaveDailyTasksInput = Schema.Struct({
  day: IsoDate,
  sheet: DailySheet,
  /**
   * The kept sheet's `updatedAt` these changes were made on, null for none kept: refused if
   * somebody has changed it since. Without it the sheet replaces whatever is kept.
   */
  was: Schema.optionalKey(Schema.NullOr(Schema.Date)),
});

/** Outstanding, for the daily tasks sheet to put on someone's line. */
export class UpcomingJob extends Schema.Class<UpcomingJob>("UpcomingJob")({
  woNo: Schema.Int,
  partNo: Schema.String,
  dueOn: IsoDate,
  route: Schema.String,
  quantity: Schema.Number,
  nextMachineCode: Schema.NullOr(Schema.String),
  /** The earliest of a step not done. */
  plannedOn: Schema.NullOr(IsoDate),
}) {}

export const UPCOMING_JOBS_LIMIT = 300;
export type SaveDailyTasksInput = typeof SaveDailyTasksInput.Type;

export class MachineDayLoad extends Schema.Class<MachineDayLoad>("MachineDayLoad")({
  machineCode: Schema.String,
  day: IsoDate,
  operationCount: NonNegativeInt,
  plannedHours: Schema.Number,
  /** 0 = closed. */
  capacityHours: Schema.Number,
  /** Catch-up or overtime: plannable by hand, left out of suggestions. */
  catchUp: Schema.Boolean,
}) {}

/** 1 = Monday ... 7 = Sunday. */
export const IsoWeekday = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }));
const DayHours = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 24 }));

/**
 * The company's (`machineCode` null) or one machine's, which overrides it for that weekday. A dated
 * calendar day overrides both.
 */
export class WorkingWeekDay extends Schema.Class<WorkingWeekDay>("WorkingWeekDay")({
  machineCode: Schema.NullOr(Schema.String),
  weekday: IsoWeekday,
  hours: Schema.Number,
  /** Catch-up or overtime: plannable by hand, left out of suggestions. */
  catchUp: Schema.Boolean,
}) {}

export class WorkingWeek extends Schema.Class<WorkingWeek>("WorkingWeek")({
  /** Monday to Sunday. */
  company: Schema.Array(WorkingWeekDay),
  /** Of the machine asked for, else of every machine. */
  overrides: Schema.Array(WorkingWeekDay),
}) {}

export const SetWorkingWeekDayInput = Schema.Struct({
  /** Omit for the company week. */
  machineCode: Schema.optionalKey(MachineCode),
  weekday: IsoWeekday,
  hours: DayHours,
  /** Needs hours above 0. */
  catchUp: Schema.optionalKey(Schema.Boolean),
});
export type SetWorkingWeekDayInput = typeof SetWorkingWeekDayInput.Type;

export class PlanningSettings extends Schema.Class<PlanningSettings>("PlanningSettings")({
  /** Working days between a suggested plan's finish and the due date. */
  bufferDays: Schema.Int,
  /**
   * The plant's working days before the due date that a job with nothing planned (and no board
   * required date) needs its board: the estimated "Board needed by".
   */
  boardLeadDays: Schema.Int,
}) {}

const SettingDays = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 30 }));

export const UpdatePlanningSettingsInput = Schema.Struct({
  bufferDays: Schema.optionalKey(SettingDays),
  boardLeadDays: Schema.optionalKey(SettingDays),
});
export type UpdatePlanningSettingsInput = typeof UpdatePlanningSettingsInput.Type;

/**
 * For an unplanned operation, worked back from the job's due date less the planning buffer through
 * each later operation's working days on its machine.
 */
export class PlanSuggestion extends Schema.Class<PlanSuggestion>("PlanSuggestion")({
  ...StepRef,
  jobDueOn: IsoDate,
  suggestedOn: IsoDate,
  latestStart: IsoDate,
  /** `latestStart` is past, so the job is suggested from today instead. */
  late: Schema.Boolean,
  /** Even planned as suggested, the job's last operation finishes after the due date. */
  finishesAfterDue: Schema.Boolean,
  /** Setup plus the remaining quantity at the run speed. */
  machineHours: Schema.Number,
  /** Normal working days it runs over. */
  days: PositiveInt,
}) {}

/**
 * On a machine's list of jobs (Bookings By Machine / Jobs By Machine): planned on or before the
 * date asked for, arrears included, not ticked complete and not fully booked.
 */
export class MachineJob extends Schema.Class<MachineJob>("MachineJob")({
  ...StepRef,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: IsoDate,
  sequenceOnDay: Schema.NullOr(Schema.Int),
  jobDueOn: IsoDate,
  jobStatus: WorksOrderStatus,
  jobSheetPrinted: Schema.Boolean,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  customerPo: Schema.String,
  customerRef: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  /** The order line's; the job's for a stock job. */
  orderQty: Schema.Number,
  plannedQty: Schema.Number,
  loadedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  bookable: Schema.Boolean,
  estimatedHours: Schema.Number,
  /** Blanks per hour; 0 when none is set, so its run has no hours. */
  runSpeed: Schema.optionalKey(Schema.Number),
  ...stepMarks,
  raisedOn: Schema.optionalKey(IsoDate),
}) {}

export const MachineJobsInput = Schema.Struct({
  machineCode: MachineCode,
  /** Arrears included, however old. */
  through: IsoDate,
});
export type MachineJobsInput = typeof MachineJobsInput.Type;

export class MachineSchedule extends Schema.Class<MachineSchedule>("MachineSchedule")({
  from: IsoDate,
  to: IsoDate,
  operations: Schema.Array(ScheduledOperation),
  days: Schema.Array(MachineDayLoad),
}) {}

/** After some moves, none of them saved (OrderlineBOX's What If). */
export class PlanWhatIf extends Schema.Class<PlanWhatIf>("PlanWhatIf")({
  schedule: MachineSchedule,
  unplanned: Schema.Array(UnplannedOperation),
}) {}

const worksOrderFilters = {
  status: Schema.optionalKey(WorksOrderStatus),
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  customerCode: Schema.optionalKey(AccountCode),
  machineCode: Schema.optionalKey(MachineCode),
  currentMachineCode: Schema.optionalKey(CurrentMachineFilter),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /**
   * Needed before this day, by the job's due date or, for a line called off in instalments, the
   * next of them. As the dashboard's late jobs count.
   */
  lateOn: Schema.optionalKey(IsoDate),
  specNo: Schema.optionalKey(ItemNo),
  /** `false`: outstanding job sheets. */
  jobSheetPrinted: Schema.optionalKey(Schema.Boolean),
  /**
   * Jobs with finished goods waiting to go to stock (`madeQty` above `bookedToStockQty`), or a
   * completed job with nothing in stock; not once the job's order line is closed, nor a kit's
   * assembly job, a sample's job or a job whose whole item is bought.
   */
  toBookToStock: Schema.optionalKey(Schema.Boolean),
  /**
   * `true`: open jobs whose order line has all shipped, so completing them is all that is left.
   * They are off the plan and last on the tablets. Not a job that makes goods again for a return or
   * a complaint.
   */
  shippedInFull: Schema.optionalKey(Schema.Boolean),
  /** Job or order number, customer code or name, part number or description contains. */
  search: Schema.optionalKey(Schema.String),
  /** By due date; default is earliest first. */
  newestFirst: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
};
export const ListWorksOrdersInput = Schema.Struct({ ...worksOrderFilters, ...Paging });
export type ListWorksOrdersInput = typeof ListWorksOrdersInput.Type;

/** Over every job. */
export class WorksOrderCounts extends Schema.Class<WorksOrderCounts>("WorksOrderCounts")({
  open: Schema.Int,
  inProgress: Schema.Int,
  /** Outstanding, from `asOf` to seven days on. */
  dueThisWeek: Schema.Int,
  /** Outstanding, before `asOf`. */
  late: Schema.Int,
  sheetsToPrint: Schema.Int,
  toBookToStock: Schema.Int,
}) {}

export const CreateStockWorksOrderInput = Schema.Struct({
  /** A finished part; the job copies its spec version's route. */
  partId: RowId,
  quantity: PositiveInt.check(atMost("quantity")),
  dueOn: IsoDate,
  jobNotes: Schema.optionalKey(Schema.String),
  specialRequirements: Schema.optionalKey(Schema.String),
});
export type CreateStockWorksOrderInput = typeof CreateStockWorksOrderInput.Type;

export const UpdateWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /**
   * A job for an order marks its order line, and a kit's component its kit, so they always agree.
   */
  rush: Schema.optionalKey(Schema.Boolean),
  jobNotes: Schema.optionalKey(Schema.String),
  specialRequirements: Schema.optionalKey(Schema.String),
  /** Also the planned quantity of operations not yet complete. */
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  dueOn: Schema.optionalKey(IsoDate),
  ...Opened,
});
export type UpdateWorksOrderInput = typeof UpdateWorksOrderInput.Type;

export const AddJobOperationInput = Schema.Struct({
  woNo: PositiveInt,
  seq: PositiveInt,
  /**
   * Required for a step of our own. For a supplier's step, where it would run in-house: left out,
   * the machine that does that work, if we have one, stands in until somebody chooses.
   */
  machineCode: Schema.optionalKey(MachineCode),
  /** The machine's standards are the defaults. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  setupMinutes: Schema.optionalKey(NonNegativeInt.check(atMost("minutes"))),
  runSpeed: Schema.optionalKey(NonNegative.check(atMost("speed"))),
  operators: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  /** Not on a step done outside. */
  plannedOn: Schema.optionalKey(IsoDate),
  /** When a supplier does the step. */
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
  piece: Schema.optionalKey(SpecRoutePiece),
});
export type AddJobOperationInput = typeof AddJobOperationInput.Type;

/**
 * For open jobs of one item that have no steps yet, in one save; planned on their suggested days
 * straight away.
 */
export const SetJobStepsInput = Schema.Struct({
  woNos: Schema.NonEmptyArray(PositiveInt).check(Schema.isMaxLength(100)),
  steps: Schema.NonEmptyArray(SpecRouteOpInput).check(Schema.isMaxLength(50)),
  /** Also the item's route, for its next jobs. */
  saveToItem: Schema.Boolean,
});
export type SetJobStepsInput = typeof SetJobStepsInput.Type;

export const UpdateJobOperationInput = Schema.Struct({
  operationId: RowId,
  /** Not with bookings; takes the new machine's standards unless given. */
  machineCode: Schema.optionalKey(MachineCode),
  /** Not while a timer runs on the step, nor once it has bookings. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Not once the step has bookings. Its planned day stays and its hours follow. */
  setupMinutes: Schema.optionalKey(NonNegativeInt.check(atMost("minutes"))),
  runSpeed: Schema.optionalKey(NonNegative.check(atMost("speed"))),
  operators: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  plannedQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /**
   * Sends the step out (and takes it off the plan); null brings it back in-house. Not with
   * bookings, nor once a purchase order covers it.
   */
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** With `machineCode`: figures typed for one machine are never saved on another. */
  ...Opened,
});
export type UpdateJobOperationInput = typeof UpdateJobOperationInput.Type;

export const ReorderJobOperationsInput = Schema.Struct({
  woNo: PositiveInt,
  /** Every step in the order the caller saw them; `JobRouteChanged` if not so now. */
  from: Schema.NonEmptyArray(RowId),
  /** In the order they should run. */
  to: Schema.NonEmptyArray(RowId),
});
export type ReorderJobOperationsInput = typeof ReorderJobOperationsInput.Type;

/** Steps were added, removed or reordered since the caller read them. */
export class JobRouteChanged extends Schema.TaggedError<JobRouteChanged>()("JobRouteChanged", {
  woNo: Schema.Int,
}) {}

/** When a change to the step was begun: refused if it moved since. */
export const PlannedAt = Schema.Struct({
  plannedOn: Schema.NullOr(IsoDate),
  machineCode: Schema.String,
});
export type PlannedAt = typeof PlannedAt.Type;

export const PlanOperationInput = Schema.Struct({
  operationId: RowId,
  /**
   * Kept when the machine works that day (a catch-up day too), else moved to its next normal
   * working day.
   */
  plannedOn: IsoDate,
  sequenceOnDay: Schema.optionalKey(Schema.NullOr(NonNegativeInt.check(atMost("quantity")))),
  /** Against cascades. */
  lock: Schema.optionalKey(Schema.Boolean),
  /** Later unlocked machine operations planned before the new date (default true). */
  pushLater: Schema.optionalKey(Schema.Boolean),
  was: Schema.optionalKey(PlannedAt),
});
export type PlanOperationInput = typeof PlanOperationInput.Type;

export const ReplanWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /**
   * The day the first step still to do starts: kept when its machine works then (a catch-up day
   * too), else its next normal working day, and each later step on its machine's next normal
   * working day after the step before. Left out, they are worked back from the job's due date
   * (`planSuggestions`), never before today.
   */
  startOn: Schema.optionalKey(IsoDate),
  /** Refused if any has moved since. */
  was: Schema.optionalKey(Schema.Array(Schema.Struct({ operationId: RowId, ...PlannedAt.fields }))),
});
export type ReplanWorksOrderInput = typeof ReplanWorksOrderInput.Type;

export const SplitWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /** For the new job; fewer than the job's quantity. */
  quantity: PositiveInt.check(atMost("quantity")),
  /** Default: the job's own. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type SplitWorksOrderInput = typeof SplitWorksOrderInput.Type;

/** The jobs named are added to job `woNo` and cancelled. */
export const MergeWorksOrdersInput = Schema.Struct({
  woNo: PositiveInt,
  otherWoNos: Schema.Array(PositiveInt).check(Schema.isMinLength(1)),
});
export type MergeWorksOrdersInput = typeof MergeWorksOrdersInput.Type;

export class MergeableJob extends Schema.Class<MergeableJob>("MergeableJob")({
  woNo: Schema.Int,
  quantity: Schema.Number,
  dueOn: IsoDate,
  splitFrom: Schema.NullOr(Schema.Int),
}) {}

export const HoldWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  reason: JobHoldReason,
  /** `reason`: what the form opened with; null when the job was not on hold. */
  ...Opened,
});
export type HoldWorksOrderInput = typeof HoldWorksOrderInput.Type;

export const SetJobCadReadyInput = Schema.Struct({ woNo: PositiveInt, ready: Schema.Boolean });
export type SetJobCadReadyInput = typeof SetJobCadReadyInput.Type;

export const MachineScheduleInput = Schema.Struct({
  /** Omit for every machine. */
  machineCode: Schema.optionalKey(MachineCode),
  from: IsoDate,
  /** At most 92 days after `from`. */
  to: IsoDate,
  includeComplete: Schema.optionalKey(Schema.Boolean),
  /** Also the steps done that were planned from this day on. */
  doneFrom: Schema.optionalKey(IsoDate),
});
export type MachineScheduleInput = typeof MachineScheduleInput.Type;

export const MoveOperationInput = Schema.Struct({
  operationId: RowId,
  /**
   * Omit to keep its machine. Another must share the operation's planning resource or operation
   * code, or be one of the current machine's kept alternates (WIPm002a), and the operation must
   * have no bookings; it then takes that machine's setup, speed and crew.
   */
  machineCode: Schema.optionalKey(MachineCode),
  /** As on `PlanOperationInput`. */
  plannedOn: IsoDate,
  /**
   * In the day's run order on the machine's planning resource, 0 = first; omit for last. The others
   * are renumbered around it.
   */
  position: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
  /** As in `PlanMove`. */
  bringLater: Schema.optionalKey(Schema.Boolean),
  was: Schema.optionalKey(PlannedAt),
});
export type MoveOperationInput = typeof MoveOperationInput.Type;

/** A Monday. */
const WeekOf = IsoDate;

export const SetMachineCrewInput = Schema.Struct({
  weekOf: WeekOf,
  machineCode: MachineCode,
  /** The whole crew for the week; an empty list clears it. */
  operatorCodes: Schema.Array(Code),
  /** Refused if somebody has changed it since. */
  was: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type SetMachineCrewInput = typeof SetMachineCrewInput.Type;

export const CopyWeekCrewInput = Schema.Struct({
  fromWeek: WeekOf,
  /** Its crew is replaced. */
  toWeek: WeekOf,
});
export type CopyWeekCrewInput = typeof CopyWeekCrewInput.Type;

export const BookingPalletInput = Schema.Struct({
  quantity: PieceCount.check(Schema.isGreaterThan(0)),
  palletTypeCode: Schema.optionalKey(Code),
});

export const BookProductionInput = Schema.Struct({
  operationId: RowId,
  goodQty: PieceCount,
  scrapQty: Schema.optionalKey(PieceCount),
  setupHours: Schema.optionalKey(NonNegative.check(atMost("hours"))),
  runHours: Schema.optionalKey(NonNegative.check(atMost("hours"))),
  downHours: Schema.optionalKey(NonNegative.check(atMost("hours"))),
  /** `downtime_reason`; only with down hours. */
  downtimeReasonCode: Schema.optionalKey(Code),
  /** `waste_reason`; only with a scrap quantity. */
  wasteReasonCode: Schema.optionalKey(Code),
  /** Who ran it, or who led the crew. */
  operatorCode: Code,
  /**
   * Hand work only. A crew booking takes no hours; it is costed at crew size × (good quantity / the
   * operation's run speed) × the labour rate.
   */
  crewSize: Schema.optionalKey(PositiveInt.check(atMost("few"))),
  /**
   * Omitted, the job's last operation completes itself once its good quantity reaches the planned
   * quantity; `false` keeps it open. Completing the last operation completes the job.
   */
  completeOperation: Schema.optionalKey(Schema.Boolean),
  /**
   * All the job's board has been used: no more shows as still to issue
   * (`WorksOrder.boardIssueCompletedAt`). `false` or omitted leaves it as it is.
   */
  materialIssueComplete: Schema.optionalKey(Schema.Boolean),
  /**
   * Actually used off each roll planned for the job (card 99, `jobRolls`). Booking the job uses
   * every roll planned and not yet used: at the feet given here, else at the planned feet. 0 takes
   * the roll off the plan unused.
   */
  rollUsed: Schema.optionalKey(
    Schema.Array(Schema.Struct({ planId: RowId, linFt: NonNegative.check(atMost("quantity")) })),
  ),
  /**
   * For paper typed in later: every report counts it on that day. Now when omitted; a later day
   * than today is refused.
   */
  bookedAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /** A retry with the same key returns the first booking. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type BookProductionInput = typeof BookProductionInput.Type;

export const BookToStockInput = Schema.Struct({
  woNo: PositiveInt,
  quantity: PieceCount.check(Schema.isGreaterThan(0)),
  /** Their sum is `quantity`. Default one pallet. */
  pallets: Schema.optionalKey(Schema.Array(BookingPalletInput)),
  receivedAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /**
   * Needed when the stock is more than the job has made (less what is already in stock), or the job
   * has nothing booked and nothing issued.
   */
  reason: Schema.optionalKey(Schema.String),
  /** Default WHSE. */
  locationCode: Schema.optionalKey(Code),
  /** Default the default warehouse. */
  warehouseCode: Schema.optionalKey(Code),
  /**
   * Close-out checks (`stockBookingWarnings`): given, the booking is checked against the order and
   * the item's packing, and when `true` (it finishes the job) also against what the board should
   * give and the last-off check. Any warning then needs `reason`. Omitted, nothing is checked.
   */
  final: Schema.optionalKey(Schema.Boolean),
  /** Who checked the last box off the machine (print, scores, glue, bundle count). */
  lastOffInitials: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(10))),
  /** A retry with the same key returns the first receipt. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type BookToStockInput = typeof BookToStockInput.Type;

/** The old system's Booking screen with Update: `stock.woNo` must be the booking's job. */
export const BookProductionToStockInput = Schema.Struct({
  booking: BookProductionInput,
  stock: BookToStockInput,
});
export type BookProductionToStockInput = typeof BookProductionToStockInput.Type;

export class ProductionToStock extends Schema.Class<ProductionToStock>("ProductionToStock")({
  booking: ProductionBooking,
  receipt: JobReceipt,
}) {}

export const ReverseJobReceiptInput = Schema.Struct({
  receiptId: RowId,
  reason: Schema.NonEmptyString,
});
export type ReverseJobReceiptInput = typeof ReverseJobReceiptInput.Type;

export const AmendJobReceiptInput = Schema.Struct({
  receiptId: RowId,
  /**
   * What the receipt should have put into stock. Less takes the difference back off its pallets,
   * from the first on; more adds it to its last pallet still in stock (a new one when none is). 0
   * takes all its stock back.
   */
  quantity: PieceCount,
  reason: Schema.NonEmptyString,
});
export type AmendJobReceiptInput = typeof AmendJobReceiptInput.Type;

export const MAX_BATCH_BOOKINGS = 100;

export const BookProductionBatchInput = Schema.Struct({
  /** Booked in order, each on its own. */
  bookings: Schema.NonEmptyArray(BookProductionInput).check(Schema.isMaxLength(MAX_BATCH_BOOKINGS)),
});
export type BookProductionBatchInput = typeof BookProductionBatchInput.Type;

export class BatchBookingResult extends Schema.Class<BatchBookingResult>("BatchBookingResult")({
  /** In the batch, from 0. */
  index: NonNegativeInt,
  operationId: RowId,
  booking: Schema.NullOr(ProductionBooking),
  /** The other lines still book. */
  error: Schema.NullOr(Schema.String),
}) {}

/** As the planning board's drag and drop makes it. */
export const PlanMove = Schema.Struct({
  operationId: RowId,
  /** As in `MoveOperationInput`. */
  machineCode: Schema.optionalKey(MachineCode),
  /** Null puts it back in the drawer. */
  plannedOn: Schema.NullOr(IsoDate),
  /** In the day's run order, 0 = first; omit for last. */
  position: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
  /**
   * The job's later steps follow on: each goes to its machine's next working day after the step
   * before it when that is sooner than now. A locked step stays, and nothing is brought past a step
   * with no day or one a supplier does.
   */
  bringLater: Schema.optionalKey(Schema.Boolean),
  /**
   * Where the saved plan had it: `applyPlanMoves` refuses if somebody has moved it since. Without
   * it the move is saved over whatever is planned.
   */
  was: Schema.optionalKey(PlannedAt),
});
export type PlanMove = typeof PlanMove.Type;

export const MAX_PLAN_MOVES = 200;

export const PlanWhatIfInput = Schema.Struct({
  from: IsoDate,
  /** At most 92 days after `from`. */
  to: IsoDate,
  doneFrom: Schema.optionalKey(IsoDate),
  /** In order, each as the board would save it, then all thrown away. */
  moves: Schema.Array(PlanMove).check(Schema.isMaxLength(MAX_PLAN_MOVES)),
});
export type PlanWhatIfInput = typeof PlanWhatIfInput.Type;

export const ApplyPlanMovesInput = Schema.Struct({
  moves: Schema.NonEmptyArray(PlanMove).check(Schema.isMaxLength(MAX_PLAN_MOVES)),
});
export type ApplyPlanMovesInput = typeof ApplyPlanMovesInput.Type;

/** Where a step a bulk move changed is now, and everything it had before. */
export const PlanUndoStep = Schema.Struct({
  operationId: RowId,
  now: PlannedAt,
  before: Schema.Struct({
    ...PlannedAt.fields,
    machineCode: MachineCode,
    sequenceOnDay: Schema.NullOr(NonNegativeInt),
    dateLocked: Schema.Boolean,
    operationCode: Schema.NullOr(Schema.String),
    setupMinutes: NonNegativeInt,
    runSpeed: NonNegative,
    operators: NonNegativeInt,
  }),
});
export type PlanUndoStep = typeof PlanUndoStep.Type;

export const UndoPlanMovesInput = Schema.Struct({
  steps: Schema.NonEmptyArray(PlanUndoStep).check(Schema.isMaxLength(5000)),
});
export type UndoPlanMovesInput = typeof UndoPlanMovesInput.Type;

export const PreviewPlanMovesInput = ApplyPlanMovesInput;
export type PreviewPlanMovesInput = typeof PreviewPlanMovesInput.Type;

/** Before anything is saved. */
export class PlanShift extends Schema.Class<PlanShift>("PlanShift")({
  ...StepRef,
  from: Schema.NullOr(IsoDate),
  /** In the run order of that day, 0 = first. */
  fromPosition: Schema.NullOr(NonNegativeInt),
  /** Null when it would come off the plan. */
  to: Schema.NullOr(IsoDate),
  jobDueOn: IsoDate,
  /** False for a step that only follows one of the moves asked for. */
  asked: Schema.Boolean,
}) {}

export const PlanArrearsInput = Schema.Struct({
  /** Operations still to do planned before this day. */
  before: IsoDate,
});
export type PlanArrearsInput = typeof PlanArrearsInput.Type;

export const ArrearsMoved = Schema.Struct({
  moved: Schema.Array(ScheduledOperation),
  undo: Schema.Array(PlanUndoStep),
});
export type ArrearsMoved = typeof ArrearsMoved.Type;

export const RescheduleArrearsInput = Schema.Struct({
  before: IsoDate,
  /**
   * On or after `before`: kept on each machine that works then, else its next normal working day.
   * Each job's later steps follow as `planOperation` pushes them.
   */
  to: IsoDate,
  /** Omit for every one. */
  operationIds: Schema.optionalKey(Schema.NonEmptyArray(RowId)),
});
export type RescheduleArrearsInput = typeof RescheduleArrearsInput.Type;

export const PlanHoursInput = Schema.Struct({
  from: IsoDate,
  /** At most 31 days after `from`. */
  to: IsoDate,
});
export type PlanHoursInput = typeof PlanHoursInput.Type;

export class PlanHoursDay extends Schema.Class<PlanHoursDay>("PlanHoursDay")({
  /** A planning line: the machines planned on it are added in. */
  machineCode: Schema.String,
  day: IsoDate,
  /** Planned that day, done or not, as the plan stands now. */
  steps: Schema.Int,
  doneSteps: Schema.Int,
  /** Crew-hours of those steps, whole. */
  plannedHours: Schema.Number,
  /** Crew-hours of setup and running that day, whatever day the step was planned on. */
  bookedHours: Schema.Number,
  downHours: Schema.Number,
}) {}

export const CorrectBookingInput = Schema.Struct({
  bookingId: RowId,
  /** Deltas: negative to reduce. */
  goodQty: Schema.optionalKey(Schema.Number.check(within("quantity"))),
  scrapQty: Schema.optionalKey(Schema.Number.check(within("quantity"))),
  setupHours: Schema.optionalKey(Schema.Number.check(correcting("hours"))),
  runHours: Schema.optionalKey(Schema.Number.check(correcting("hours"))),
  downHours: Schema.optionalKey(Schema.Number.check(correcting("hours"))),
  notes: Schema.optionalKey(Schema.String),
  /**
   * What the booking stood at, corrections included: refused if somebody has corrected it since, so
   * two people never take the same difference off twice.
   */
  was: Schema.optionalKey(
    Schema.Struct({
      goodQty: Schema.Number,
      scrapQty: Schema.Number,
      setupHours: Schema.Number,
      runHours: Schema.Number,
      downHours: Schema.Number,
    }),
  ),
  /** A retry with the same key returns the correction already made. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type CorrectBookingInput = typeof CorrectBookingInput.Type;

export const ListBookingsInput = Schema.Struct({
  machineCode: Schema.optionalKey(MachineCode),
  woNo: Schema.optionalKey(PositiveInt),
  operationId: Schema.optionalKey(RowId),
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListBookingsInput = typeof ListBookingsInput.Type;

/** Rounded up: 400 with 5% is 420, 401 is 422. */
export const withOverage = (sheets: number, pct: number): number =>
  pct <= 0 ? sheets : Math.ceil(Math.round(sheets * (100 + pct) * 100) / 10_000 - 1e-9);

/**
 * `rest` of the sheets needed are the job's own board, ordered at the sheets it needs, so the
 * overage is on the stock sheets only: 150 needed with 50 of them ordered is 105 + 50 = 155 at 5%.
 * The server works out `WorksOrder.boardTargetQty` the same way.
 */
export const boardToIssue = (needed: number, rest: number, pct: number): number =>
  withOverage(needed - rest, pct) + rest;

/**
 * Exactly one of `partId` and `palletId`. From the part's stock as a whole, sheets come off the
 * pallets allocated to the job first, then free pallets oldest first.
 */
export const IssueMaterialInput = Schema.Struct({
  woNo: PositiveInt,
  partId: Schema.optionalKey(RowId),
  palletId: Schema.optionalKey(RowId),
  /**
   * With `partId`: the PO lot, as on the supplier's load tag (null = the PO unknown lot). Omit to
   * take the job's held sheets, then free sheets oldest PO first.
   */
  fromPoRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  quantity: Positive.check(atMost("quantity")),
  /** Of `quantity`. */
  damagedQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  shortQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  notes: Schema.optionalKey(Schema.String),
  /** Required for board other than the spec's; the job is then costed with it. */
  substitute: Schema.optionalKey(Schema.Boolean),
  /** Default now; not in the future. */
  issuedAt: Schema.optionalKey(Schema.Date),
  /**
   * Chosen by whoever issues stock board, and kept on the job (`WorksOrder.boardOveragePct`).
   * Omitted keeps what the job had. It sets what is still to issue; `quantity` is not held to it.
   */
  overagePct: Schema.optionalKey(BoardOveragePct),
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type IssueMaterialInput = typeof IssueMaterialInput.Type;

export const ReverseMaterialIssueInput = Schema.Struct({
  issueId: RowId,
  /** Defaults to everything still returnable. */
  quantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
  /** A retry with the same key returns the return already made. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type ReverseMaterialIssueInput = typeof ReverseMaterialIssueInput.Type;

export const CompleteOperationInput = Schema.Struct({
  operationId: RowId,
  /**
   * `false` reopens it. Default true. Ticking the job's last operation completes the job and ticks
   * every operation, as booking it complete does. Refused on a kit job, whose steps are done with
   * `assembleKits`.
   */
  complete: Schema.optionalKey(Schema.Boolean),
});
export type CompleteOperationInput = typeof CompleteOperationInput.Type;

export const CompleteWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /**
   * Where finished stock the order does not need (`WorksOrder.leftoverQty`) goes: `waste` writes it
   * off with its cost charged to the order, `stock` releases it to free stock. Required when there
   * is some.
   */
  leftover: Schema.optionalKey(LeftoverDisposition),
  /**
   * Required when the job's board was never issued, or nothing was booked on it; ignored otherwise.
   */
  reason: Schema.optionalKey(Schema.String),
});
export type CompleteWorksOrderInput = typeof CompleteWorksOrderInput.Type;

export const PlanSuggestionsInput = Schema.Struct({
  /** Omit for every job with unplanned operations. */
  woNo: Schema.optionalKey(PositiveInt),
});
export type PlanSuggestionsInput = typeof PlanSuggestionsInput.Type;

export const AcceptPlanSuggestionsInput = Schema.Struct({
  /** Ones no longer suggested are skipped. */
  operationIds: Schema.NonEmptyArray(RowId),
});
export type AcceptPlanSuggestionsInput = typeof AcceptPlanSuggestionsInput.Type;

const WoNoPayload = { woNo: PositiveInt };

export class ProductionRpcs extends RpcGroup.make(
  Rpc.make("listWorksOrders", {
    payload: ListWorksOrdersInput,
    success: Schema.Array(WorksOrderSummary),
  }),
  /** `listWorksOrders` a page at a time, with no cap. */
  Rpc.make("pageWorksOrders", {
    payload: { ...worksOrderFilters, ...PageRequest },
    success: ListPage(WorksOrderSummary),
  }),
  /** With `asOf` as today. */
  Rpc.make("worksOrderCounts", {
    payload: { asOf: IsoDate },
    success: WorksOrderCounts,
  }),
  Rpc.make("getWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: NotFound,
  }),
  Rpc.make("createStockWorksOrder", {
    payload: CreateStockWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("updateWorksOrder", {
    payload: UpdateWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("getJobSheet", {
    payload: WoNoPayload,
    success: JobSheet,
    error: NotFound,
  }),
  Rpc.make("listOrderLineJobs", {
    /** `asOf`: today, to tell board on order from board late. */
    payload: { orderNo: PositiveInt, asOf: IsoDate },
    success: Schema.Array(OrderLineJob),
  }),
  /**
   * `getJobSheet` for staff with `orders.view`, for a job made for one of the order's lines.
   * Reading it records nothing.
   */
  Rpc.make("getOrderJobSheet", {
    payload: { orderNo: PositiveInt, woNo: PositiveInt },
    success: JobSheet,
    error: NotFound,
  }),
  Rpc.make("markJobSheetPrinted", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * All in one go, so leaving the page while they are recorded misses none. A cancelled job, or one
   * that is gone, is left out and named in `refused`.
   */
  Rpc.make("markJobSheetsPrinted", {
    payload: {
      woNos: Schema.Array(PositiveInt).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    },
    success: Schema.Struct({
      refused: Schema.Array(Schema.Struct({ woNo: Schema.Int, message: Schema.String })),
    }),
  }),
  Rpc.make("addJobOperation", {
    payload: AddJobOperationInput,
    success: JobOperation,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      AlreadyExists,
      UnknownReference,
    ]),
  }),
  /** Refused for a job that has steps already, so pressing it again adds nothing. */
  Rpc.make("setJobSteps", {
    payload: SetJobStepsInput,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("updateJobOperation", {
    payload: UpdateJobOperationInput,
    success: JobOperation,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("deleteJobOperation", {
    payload: { operationId: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Steps with work booked, timed, sent or received, or ticked complete, stay where they are and
   * nothing goes ahead of them; steps on a purchase order keep their order among themselves.
   * Planned days follow the new order.
   */
  Rpc.make("reorderJobOperations", {
    payload: ReorderJobOperationsInput,
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, JobRouteChanged]),
  }),
  Rpc.make("planOperation", {
    payload: PlanOperationInput,
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * From `startOn` (OrderlineBOX's planned-date change on the job screen), or back from the due
   * date without one: every in-house step still to do, in order. Locked dates stay and the steps
   * after them follow on; steps done outside keep their purchase order dates.
   */
  Rpc.make("replanWorksOrder", {
    payload: ReplanWorksOrderInput,
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("machineSchedule", {
    payload: MachineScheduleInput,
    success: MachineSchedule,
    error: ValidationFailed,
  }),
  /** In plan order. */
  Rpc.make("machineJobs", {
    payload: MachineJobsInput,
    success: Schema.Array(MachineJob),
    error: NotFound,
  }),
  /** The planning board's drag and drop. */
  Rpc.make("moveOperation", {
    payload: MoveOperationInput,
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Hours and flags are worked out as if the moves were saved; nothing is. */
  Rpc.make("planWhatIf", {
    payload: PlanWhatIfInput,
    success: PlanWhatIf,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The steps whose day `moves` would change, and the later ones that follow them, by job and step;
   * nothing is saved. A step that keeps its day is left out.
   */
  Rpc.make("previewPlanMoves", {
    payload: PreviewPlanMovesInput,
    success: Schema.Array(PlanShift),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("previewReplan", {
    payload: ReplanWorksOrderInput,
    success: Schema.Array(PlanShift),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** All or none. */
  Rpc.make("applyPlanMoves", {
    payload: ApplyPlanMovesInput,
    success: Schema.Struct({
      /** Of the moves asked for. */
      moved: Schema.Int,
      /** The later steps that followed included. */
      undo: Schema.Array(PlanUndoStep),
    }),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Exactly as they were, all or none: day, place in the run order, lock, machine and its
   * standards. Refused if any has been moved, booked on or finished since. Returns how many went
   * back.
   */
  Rpc.make("undoPlanMoves", {
    payload: UndoPlanMovesInput,
    success: Schema.Int,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** By planning line and day; days with neither left out. */
  Rpc.make("planHours", {
    payload: PlanHoursInput,
    success: Schema.Array(PlanHoursDay),
    error: ValidationFailed,
  }),
  /**
   * OrderlineBOX PCKt020c: in-house operations of open jobs still to do that are planned before
   * `before`, in plan order.
   */
  Rpc.make("planArrears", {
    payload: PlanArrearsInput,
    success: Schema.Array(ScheduledOperation),
  }),
  /** All the arrears, or some of them, to one day. */
  Rpc.make("rescheduleArrears", {
    payload: RescheduleArrearsInput,
    success: ArrearsMoved,
    error: ValidationFailed,
  }),
  Rpc.make("unplanOperation", {
    payload: { operationId: RowId, was: Schema.optionalKey(PlannedAt) },
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Of open jobs, earliest due first. */
  Rpc.make("unplannedOperations", {
    success: Schema.Array(UnplannedOperation),
  }),
  /** Nothing is saved. */
  Rpc.make("planSuggestions", {
    payload: PlanSuggestionsInput,
    success: Schema.Array(PlanSuggestion),
  }),
  /** Returns the suggestions applied. */
  Rpc.make("acceptPlanSuggestions", {
    payload: AcceptPlanSuggestionsInput,
    success: Schema.Array(PlanSuggestion),
  }),
  Rpc.make("workingWeek", {
    payload: { machineCode: Schema.optionalKey(MachineCode) },
    success: WorkingWeek,
    error: NotFound,
  }),
  Rpc.make("setWorkingWeekDay", {
    payload: SetWorkingWeekDayInput,
    success: WorkingWeek,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** The weekday follows the company week again. */
  Rpc.make("clearWorkingWeekDay", {
    payload: { machineCode: MachineCode, weekday: IsoWeekday },
    success: WorkingWeek,
    error: NotFound,
  }),
  Rpc.make("planningSettings", {
    success: PlanningSettings,
  }),
  Rpc.make("updatePlanningSettings", {
    payload: UpdatePlanningSettingsInput,
    success: PlanningSettings,
  }),
  Rpc.make("weekCrew", {
    payload: { weekOf: WeekOf },
    success: WeekCrew,
    error: ValidationFailed,
  }),
  /** Of each active operator; those with none are left out. */
  Rpc.make("usualMachines", {
    payload: { asOf: IsoDate },
    success: Schema.Array(UsualMachine),
  }),
  Rpc.make("dailyTasks", {
    payload: { day: IsoDate },
    success: DailyTasks,
  }),
  Rpc.make("saveDailyTasks", {
    payload: SaveDailyTasksInput,
    success: Schema.Struct({ updatedAt: Schema.Date }),
    error: InvalidState,
  }),
  /** It starts again from the plan. */
  Rpc.make("clearDailyTasks", {
    payload: { day: IsoDate },
  }),
  /**
   * Outstanding and due on or before `through`, soonest first, at most `UPCOMING_JOBS_LIMIT`.
   * Without `from`, overdue ones of any age too.
   */
  Rpc.make("upcomingJobs", {
    payload: { from: Schema.optionalKey(IsoDate), through: IsoDate },
    success: Schema.Array(UpcomingJob),
  }),
  Rpc.make("setMachineCrew", {
    payload: SetMachineCrewInput,
    success: WeekCrew,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("copyWeekCrew", {
    payload: CopyWeekCrewInput,
    success: WeekCrew,
    error: ValidationFailed,
  }),
  /**
   * Refused until board is issued to a job whose spec names one, on a step done outside, and on a
   * kit job (`assembleKits`). Booking the last operation complete completes the job.
   */
  Rpc.make("bookProduction", {
    payload: BookProductionInput,
    success: ProductionBooking,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * OrderlineBOX PCKt033: each is booked on its own with every rule `bookProduction` applies. A
   * line refused says why and does not stop the others.
   */
  Rpc.make("bookProductionBatch", {
    payload: BookProductionBatchInput,
    success: Schema.Array(BatchBookingResult),
  }),
  Rpc.make("correctBooking", {
    payload: CorrectBookingInput,
    success: ProductionBooking,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("listBookings", {
    payload: ListBookingsInput,
    success: Schema.Array(ProductionBooking),
  }),
  /** `listBookings` a page at a time, with no cap. */
  Rpc.make("pageBookings", {
    payload: { ...ListBookingsInput.fields, ...PageRequest },
    success: ListPage(ProductionBooking),
  }),
  /**
   * Allowed on a complete job: booking its last operation completes it before the stock comes off.
   * Refused until board is issued to a job whose spec names one, on a kit job (`assembleKits`), and
   * on a sample's job, whose boxes never go into stock.
   */
  Rpc.make("bookToStock", {
    payload: BookToStockInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * `bookProduction` and `bookToStock` in one transaction, with every rule of both: either both are
   * booked or neither is. A retry with the same idempotency keys returns what the first call
   * booked.
   */
  Rpc.make("bookProductionToStock", {
    payload: BookProductionToStockInput,
    success: ProductionToStock,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Refused once any of its pallets has been despatched, moved, split, allocated, adjusted or
   * counted, and on a kit's receipt. Returns the reversal.
   */
  Rpc.make("reverseJobReceipt", {
    payload: ReverseJobReceiptInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Refused on a reversal, an amendment, a reversed receipt and a kit's receipt, and when its
   * pallets no longer hold the stock to take back. Returns the amendment.
   */
  Rpc.make("amendJobReceipt", {
    payload: AmendJobReceiptInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("issueMaterial", {
    payload: IssueMaterialInput,
    /** One per pallet the material came off; damaged, short and notes on the first. */
    success: Schema.Array(MaterialIssue),
    error: Schema.Union([
      NotFound,
      InvalidState,
      InsufficientStock,
      ValidationFailed,
      // Far more sheets than the job needs (docs/surprising-numbers.md).
      NeedsConfirming,
    ]),
  }),
  Rpc.make("reverseMaterialIssue", {
    payload: ReverseMaterialIssueInput,
    success: MaterialIssue,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("completeOperation", {
    payload: CompleteOperationInput,
    success: JobOperation,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Ticks every operation too. Stock beyond what the order line still has to despatch is cleared
   * (`leftover`), and a line with nothing left to despatch closes; on a job already complete (its
   * last operation was booked) that is all it does. Board still held for the job goes back to free
   * stock.
   */
  Rpc.make("completeWorksOrder", {
    payload: CompleteWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * To book overs or put a mistake right: in progress (open if nothing was done on it), with the
   * operations its completion ticked, and its last one, unticked. Leftover stock already cleared
   * and an order line already closed stay as they are. Refused on a job that is not complete.
   */
  Rpc.make("reopenWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * No timer can be started on it until it is released. One already running carries on, and the job
   * keeps its place in the plan. Holding a held job changes its reason.
   */
  Rpc.make("holdWorksOrder", {
    payload: HoldWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("releaseWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Marking a job already marked keeps who marked it first. */
  Rpc.make("setJobCadReady", {
    payload: SetJobCadReadyInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * `quantity` of it goes onto a new job for the same order line (or for stock), with the job's
   * steps, planned on their suggested days; what it makes is held for the order line too. Refused
   * with `InvalidState` once the job has started or has board or outside work arranged for it, and
   * for a kit's, a component's or a sample's job. Answers with the new job.
   */
  Rpc.make("splitWorksOrder", {
    payload: SplitWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Jobs nothing was done on, of one order line, or for stock of one item. The others are
   * cancelled. The line's first job is always the one kept, so the answer may not be the job asked
   * for.
   */
  Rpc.make("mergeWorksOrders", {
    payload: MergeWorksOrdersInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("mergeableJobs", {
    payload: WoNoPayload,
    success: Schema.Array(MergeableJob),
  }),
  /**
   * Only a job nothing was done on. Board held for it goes back to free stock. Board still to come
   * on a board PO is refused with `BoardOnOrder` unless `boardPo` says what to do with it; `cancel`
   * needs `purchasing.edit` (`Forbidden`).
   */
  Rpc.make("cancelWorksOrder", {
    payload: { woNo: PositiveInt, boardPo: Schema.optionalKey(CancelLineBoardPo) },
    success: WorksOrder,
    error: Schema.Union([Forbidden, NotFound, InvalidState, BoardOnOrder]),
  }),
).middleware(Authentication) {}
