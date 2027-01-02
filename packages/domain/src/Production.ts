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
 * Production: works orders (jobs) with their routing of operations, manual planning per
 * machine and day, production bookings (good, scrap, time) and material issued to jobs.
 *
 * A job's routing holds machine operations only, each run in-house or done outside by a
 * supplier (Outwork.ts). Board goes to the job with
 * `issueMaterial`; finished goods come off it with `bookToStock`, which puts them on pallets
 * allocated to the job (docs/departures.md, "Routing holds machine steps only").
 *
 * Job numbers: every job, for an order line or for stock, takes the next number of one series
 * (10001, 10002, ...). Jobs brought over from OrderlineBOX keep theirs (300052, 30005202).
 */

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const JobMachineCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

/**
 * A job's current machine, to filter on: a machine code, or "outwork" for a job whose current
 * step a supplier does (`nextMachineCode`).
 */
export const CurrentMachineFilter = Schema.Union([JobMachineCode, Schema.Literal("outwork")]);

export const WorksOrderStatus = Schema.Literals(["open", "in_progress", "complete", "cancelled"]);
export type WorksOrderStatus = typeof WorksOrderStatus.Type;

// ---------------------------------------------------------------------------------------
// Outputs

/**
 * Where one step of a job stands among the others, in route order:
 *
 * - `current`: nothing has to run before it. The job's first step not done; on a laminated box
 *   the sleeve and the outer each have one until they meet.
 * - `started`: work was booked or timed on it although a step before it is not finished.
 * - `later`: it waits for the step before it.
 * - `done`: ticked complete, or its planned quantity all booked, scrap included.
 */
export const JobStepState = Schema.Literals(["current", "started", "later", "done"]);
export type JobStepState = typeof JobStepState.Type;

export class JobStep extends Schema.Class<JobStep>("JobStep")({
  /** Its place in the job's route, from 1, steps done and steps done outside included. */
  no: PositiveInt,
  /** The job's steps. */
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
  /** Blanks per hour. */
  runSpeed: Schema.Number,
  operators: NonNegativeInt,
  plannedQty: Schema.Number,
  plannedOn: Schema.NullOr(IsoDate),
  /** Run order within the machine's day. */
  sequenceOnDay: Schema.NullOr(Schema.Int),
  /** A locked date is not moved by cascades. */
  dateLocked: Schema.Boolean,
  bookedQty: Schema.Number,
  scrappedQty: Schema.Number,
  /** max(planned - booked - scrapped, 0). */
  remainingQty: Schema.Number,
  /**
   * What has reached this step to run: nothing until the job sheet is printed; then the
   * planned quantity on the piece's first step, and on a later step the good quantity booked
   * on the step before it (of the same piece), so each booking loads the next step.
   */
  loadedQty: Schema.Number,
  /**
   * OrderlineBOX's "bookable": the job sheet is printed, the job and step are open, the step
   * is run in-house (not outwork, not a kit's assembly) and something is loaded on it. Shown,
   * not enforced: RL One's own booking rules decide what is refused.
   */
  bookable: Schema.Boolean,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** Crew-hours still to do: setup / 60 + remaining / speed x crew. */
  estimatedHours: Schema.Number,
  bookingCount: NonNegativeInt,
  completedAt: Schema.NullOr(Schema.Date),
  /**
   * Set when a supplier does the step (an `outside_process` code): it is ordered and received
   * on a purchase order (Outwork.ts), never planned or booked. `machineCode` is then where it
   * would run in-house.
   */
  outsideProcessCode: Schema.NullOr(Schema.String),
  /** The outside process in words. */
  outsideProcess: Schema.NullOr(Schema.String),
  /** Hand work (assembly, stripping, ...): booked by crew, without hours. */
  handWork: Schema.Boolean,
  /** Its place in the job's route, and whether it is the one to run. */
  step: Schema.optionalKey(JobStep),
}) {}

export class ProductionBooking extends Schema.Class<ProductionBooking>("ProductionBooking")({
  id: RowId,
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** A stock-adjustment reason; only on bookings made before the downtime and waste lists. */
  reasonCode: Schema.NullOr(Schema.String),
  /** Why the machine stood (`downtime_reason` code). */
  downtimeReasonCode: Schema.NullOr(Schema.String),
  /** Why sheets were scrapped (`waste_reason` code). */
  wasteReasonCode: Schema.NullOr(Schema.String),
  /**
   * Who ran it; on a crew booking, who led the crew. Null only on corrections, on what
   * reconciling a job books, and on bookings made before every booking named one.
   */
  operatorCode: Schema.NullOr(Schema.String),
  /** Who worked it with the operator, as said on the tablet: a record, not in the hours or cost. */
  helperNames: Schema.Array(Schema.String),
  /** People on the crew, for hand work booked by crew rather than by hours. */
  crewSize: Schema.NullOr(PositiveInt),
  /**
   * On a crew booking, the standard labour hours it is costed at: crew size x good quantity /
   * the operation's run speed. Null on other bookings.
   */
  stdLabourHours: Schema.NullOr(Schema.Number),
  bookedAt: Schema.Date,
  notes: Schema.String,
  /** Set on a correcting booking: the booking it corrects (its values are deltas). */
  correctsId: Schema.NullOr(RowId),
  /** Who made the correction (the name on their account); null on any other booking. */
  correctedBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  idempotencyKey: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** Finished goods booked off a job into stock, on one or more pallets. */
export class JobReceipt extends Schema.Class<JobReceipt>("JobReceipt")({
  id: RowId,
  woNo: Schema.Int,
  quantity: Schema.Number,
  /** Cost per unit the pallets carry (the order line's cost price); null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  receivedAt: Schema.Date,
  /** Assembled kits: the crew lead and the people on the crew. Null for any other job. */
  operatorCode: Schema.NullOr(Schema.String),
  crewSize: Schema.NullOr(PositiveInt),
  notes: Schema.String,
  /**
   * Why stock went in beyond what the job made, or with nothing made or issued; why a reversal
   * was made. Empty when nobody had to say.
   */
  reason: Schema.String,
  palletIds: Schema.Array(RowId),
  /** Set on a reversal (negative quantity): the receipt it takes back out of stock. */
  reversalOf: Schema.NullOr(RowId),
  /** A receipt someone has since reversed. */
  reversed: Schema.Boolean,
  /** Set on an amendment (the change in quantity): the receipt it amends. */
  amendsId: Schema.NullOr(RowId),
  /** The receipt's quantity with its amendments; an amendment's own change on an amendment. */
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
  /** The pallet's cost per unit; null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  issuedAt: Schema.Date,
  /** Set on a return: the issue it reverses. */
  reversalOf: Schema.NullOr(RowId),
  /** On an issue: quantity still returnable (issued less returns). */
  returnableQty: Schema.Number,
  /** Sheets of the issue found damaged. On record only: stock moves by `quantity`. */
  damagedQty: Schema.Number,
  /** Sheets the pallet was short. On record only. */
  shortQty: Schema.Number,
  notes: Schema.String,
  /** The board issued stands in for the board the job's spec names. */
  substitute: Schema.Boolean,
  /**
   * Board, rolls and trim: the PO the material came from (the PO number on the supplier's load
   * tag; for trim, the PO the sheets were first bought on). Null when it is not known.
   */
  poRef: Schema.NullOr(Schema.String),
  /** The sheets were trim (issued at $0). */
  trim: Schema.Boolean,
  /** Board sheets (or trim), which are traced by PO. */
  isBoard: Schema.Boolean,
  /** What `quantity` is counted in: EAC (sheets, for board), LB for a roll, LTR for most inks. */
  unitCode: Schema.String,
}) {}

export const LeftoverDisposition = Schema.Literals(["waste", "stock"]);
export type LeftoverDisposition = typeof LeftoverDisposition.Type;

/**
 * Finished stock still on a job when it was completed with its order line closed: written
 * off to waste (its cost charged to the order) or released to free stock.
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

/** A pallet of finished stock the job produced. */
export class WorksOrderPallet extends Schema.Class<WorksOrderPallet>("WorksOrderPallet")({
  palletId: RowId,
  partNo: Schema.String,
  /** Quantity booked onto the pallet. */
  producedQty: Schema.Number,
  /** Quantity on the pallet now. */
  quantity: Schema.Number,
  /** Goods left on it, on a BOL or a manual invoice that stands: not one cancelled since. */
  shipped: Schema.Boolean,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** Why a job is on hold: what it waits for, up to 300 characters. */
export const JobHoldReason = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(300));

/**
 * A job on hold: no timer is started on it until the office releases it. Its plan stays, and
 * so does what is already booked. Only an open or in-progress job is on hold.
 */
export class JobHold extends Schema.Class<JobHold>("JobHold")({
  reason: Schema.String,
  /** Who put it on hold; null when that user is gone. */
  heldBy: Schema.NullOr(Schema.String),
  heldOn: IsoDate,
}) {}

/**
 * The job's CAD is done: who marked it and when. It says so on the job and in planning, and
 * stops nothing: a job without it can be planned and run.
 */
export class JobCadReady extends Schema.Class<JobCadReady>("JobCadReady")({
  /** Who marked it; null when that user is gone. */
  readyBy: Schema.NullOr(Schema.String),
  readyOn: IsoDate,
}) {}

/**
 * What a redo job makes again: goods a customer sent back, or those of a complaint that links the
 * job, or its order, as the redo.
 */
export class JobRedo extends Schema.Class<JobRedo>("JobRedo")({
  source: Schema.Literals(["return", "complaint"]),
  /** The return's or complaint's number. */
  sourceNo: Schema.Int,
  /** A return's reason code (`CustomerReturnReason`); a complaint's in words. */
  reason: Schema.String,
  /** The job the goods were made on; null for a complaint, which names none. */
  originalWoNo: Schema.NullOr(Schema.Int),
}) {}

const WorksOrderSummaryFields = {
  woNo: Schema.Int,
  /** Null for a stock job and a sample's. */
  salesOrderLineId: Schema.NullOr(RowId),
  /** The sample the job makes; null for every other job. Its boxes never go into stock. */
  sample: Schema.NullOr(JobSample),
  /** Why the job is on hold; null (or absent) when it is not. */
  hold: Schema.optionalKey(Schema.NullOr(JobHold)),
  /** Its CAD is marked ready; null (or absent) when it is not. */
  cadReady: Schema.optionalKey(Schema.NullOr(JobCadReady)),
  /** Rush: its order line is, its kit is, or it was marked itself. */
  rush: Schema.optionalKey(Schema.Boolean),
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  /** The customer's own reference for the part (the spec's customer ref); empty with none. */
  customerRef: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  /** The order's customer, or the part's customer for a stock job. */
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
  description: Schema.String,
  quantity: Schema.Number,
  dueOn: IsoDate,
  status: WorksOrderStatus,
  /** Not finished, but its order line has nothing left to ship: only completing it is left. */
  shippedInFull: Schema.optionalKey(Schema.Boolean),
  /** With `shippedInFull`: the line was closed before all of it shipped, so no more will. */
  orderClosedShort: Schema.optionalKey(Schema.Boolean),
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  completedAt: Schema.NullOr(Schema.Date),
  /** Machine of the first operation not done (`JobStep`); "outwork" when a supplier does it. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Earliest planned date of an incomplete operation. */
  plannedOn: Schema.NullOr(IsoDate),
  /** Quantity booked to stock (`bookToStock`), net of reversals. */
  bookedToStockQty: Schema.Number,
  /** Good quantity booked on the job's last operation: what it has made. 0 with no route. */
  madeQty: Schema.Number,
  /** Material issued to the job, net of returns (every part but ink, which is weighed). */
  issuedQty: Schema.Number,
  /** A kit component's job: the kit job it makes the component for. */
  kitWoNo: Schema.NullOr(Schema.Int),
  /** A kit component's job: the sales order the kit is for; null for a kit made for stock. */
  kitOrderNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
};

export class WorksOrderSummary extends Schema.Class<WorksOrderSummary>("WorksOrderSummary")(
  WorksOrderSummaryFields,
) {}

/**
 * What a job's board costs it (docs/departures.md, "Board issued costs the job"):
 * finished stock goes in at the cost price plus, for each box, its sheets times what the board
 * issued cost a sheet less the planned cost.
 */
export class JobBoardCosting extends Schema.Class<JobBoardCosting>("JobBoardCosting")({
  /**
   * Sheets of board the job needs (no overs), outer board only on a laminated job: the stock sheets
   * a board decision chose for it, and the item's own board for what they leave.
   */
  plannedSheets: Schema.Number,
  /** What one of those sheets is planned to cost, on average; null when it is not known. */
  plannedSheetCost: Schema.NullOr(Schema.Number),
  /**
   * Where the planned cost comes from: the stock sheet's register cost, what the spec's own
   * board issued to the job cost, what its own board held for the job cost, or what the stock
   * sheets a board decision chose cost.
   */
  plannedFrom: Schema.NullOr(Schema.Literals(["register", "issued", "held", "stock"])),
  /** Board issued, net of returns (a laminated job's inner-sleeve board not counted). */
  issuedSheets: Schema.Number,
  /** What that board cost, at its pallets' cost. */
  issuedCost: Schema.Number,
  /** Of `issuedSheets`, those from stock with no cost (not trim, which is at $0 on purpose). */
  uncostedSheets: Schema.Number,
  /** The order line's cost price (a component or stock job's own unit cost). */
  baseUnitCost: Schema.Number,
  /** Added to each unit for board issued at a cost other than planned (negative: less). */
  adjustmentEach: Schema.Number,
  /** What finished stock booked from the job now goes in at, each. */
  stockUnitCost: Schema.Number,
}) {}

/**
 * What a job was sold for against what it cost (docs/departures.md, "Job margin and gross profit
 * by job"), in Canadian dollars: gross profit is `sales` less a cost.
 */
export const JobMargin = Schema.Struct({
  /** What the order line shipped once it is complete; what was ordered until then. */
  soldQty: Schema.Number,
  /** The order line is complete, so `soldQty` is what shipped. */
  shipped: Schema.Boolean,
  /** `soldQty` at the line's price, before tax, charges and freight. */
  sales: Schema.Number,
  /** `soldQty` at the item's quoted cost, kept on the order line. Null when never costed. */
  quotedCost: Schema.NullOr(Schema.Number),
  /**
   * Material, labour, outwork and sundries, and landed charges, as in `JobCosts`, of the job and any
   * split off it. Null when nothing is recorded yet.
   */
  actualCost: Schema.NullOr(Schema.Number),
  /** Machines with time booked to them and no labour rate: that time is in `actualCost` at $0.00. */
  noRateMachines: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The job and any split off it are complete, so `actualCost` should be all in. */
  finished: Schema.optionalKey(Schema.Boolean),
});
export type JobMargin = typeof JobMargin.Type;

/** What a job has cost so far. */
export class JobCosts extends Schema.Class<JobCosts>("JobCosts")({
  /** Material issued, net of returns, at the pallets' cost. */
  material: Schema.Number,
  /**
   * Bookings at each work centre's labour rate: crew bookings at their standard labour hours,
   * the others at the hours booked (setup for one person, running for the operation's crew).
   */
  labour: Schema.Number,
  /**
   * Outwork, and sundries bought for the job, received at their purchase order price, in
   * Canadian dollars at the order's exchange rate when it has one.
   */
  outwork: Schema.Number,
  /**
   * Charges on what was bought for it, in Canadian dollars: supplier invoice charges that name
   * the job (duty, a broker's fee), and its share by value of those on its purchase orders.
   */
  landed: Schema.Number,
  /** The board's cost, planned and issued; null when the job's spec names no board. */
  board: Schema.NullOr(JobBoardCosting),
}) {}

/**
 * What a board must be cut into for a job: its main blank and how many it takes, with the sheet
 * and the number out `boardRequiredQty` counts. `boardUse` works out what any other sheet gives.
 */
export const JobBoardLayout = Schema.Struct({
  /** The blank, sixteenths, across the deckle and down the chop; null when the item has none. */
  blankWidth16ths: Schema.NullOr(Schema.Int),
  blankLength16ths: Schema.NullOr(Schema.Int),
  /** The blank may turn on the sheet (die cut). */
  rotate: Schema.Boolean,
  /** A partition's pieces: they, not the blank, say how many of it another sheet gives. */
  partition: Schema.optionalKey(Schema.NullOr(SpecPartition)),
  /** Blanks the job takes: its quantity times the pieces a box takes. */
  blanks: Schema.Number,
  /** The job's own sheet: the stock sheet decided for it, else the item's. Null when unknown. */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** Blanks out of that sheet as the job counts them; null when a decision could not say. */
  numberUp: Schema.NullOr(PositiveInt),
  /** Sheets in `boardRequiredQty` not cut from the main blank (second component, sleeve). */
  otherSheets: NonNegativeInt,
});
export type JobBoardLayout = typeof JobBoardLayout.Type;

/** Sheets received for a job that are not what was ordered, waiting for somebody to accept them. */
export class SetAsideBoard extends Schema.Class<SetAsideBoard>("SetAsideBoard")({
  grnLineId: RowId,
  grnNo: Schema.Int,
  poNo: Schema.Int,
  /** The board that was ordered. */
  partNo: Schema.String,
  sheets: Schema.Number,
  /** What came, as the receiver wrote it. */
  note: Schema.String,
}) {}

/** The last step of a job still to do, when it is planned after the job is due. */
export const LateFinish = Schema.Struct({
  on: IsoDate,
  machineCode: Schema.NullOr(Schema.String),
  /** The machine's description; null when it has none. */
  machineName: Schema.NullOr(Schema.String),
});
export type LateFinish = typeof LateFinish.Type;

export class WorksOrder extends Schema.Class<WorksOrder>("WorksOrder")({
  ...WorksOrderSummaryFields,
  /**
   * The day the job was raised, or its order's date when that is earlier (a job brought over from
   * OrderlineBOX): nothing was made on it before then.
   */
  raisedOn: Schema.optionalKey(IsoDate),
  /**
   * The job changed after its sheet was printed, so that copy is void: "Job sheet printed
   * 12/18/26 is void: item changed to ZZ100.1". Empty when no copy was voided. Until the sheet is
   * printed again (`jobSheetPrintedAt` null) it needs a reprint. Its item, quantity and order
   * line's instructions void it, splitting or merging the job, a board decision that puts it on
   * stock sheets or takes it off them, and its due date until it starts.
   */
  jobSheetVoidNote: Schema.String,
  /** The job is open and its customer is on stop. Absent for staff without `contacts.view`. */
  customerOnStop: Schema.optionalKey(Schema.Boolean),
  /**
   * The order line a new due date for the job would move (`rescheduleDeliveries`); null for a
   * job with none, or whose line has call-offs, each with a date of its own.
   */
  movableLineId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** Set when a delivery of its order line is due later than we first promised. */
  dateMove: Schema.optionalKey(Schema.NullOr(OrderDateMove)),
  /**
   * What the order line takes now, when that was changed and this job still makes what the line
   * took before (a started job is not resized with its line); null when the two agree.
   */
  orderLineQtyNow: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /** The job this one was split off (`splitWorksOrder`); null for any other. */
  splitFrom: Schema.NullOr(Schema.Int),
  /** What the job makes again; null (or absent) for a job that is no redo. */
  redoFor: Schema.optionalKey(Schema.NullOr(JobRedo)),
  /** The jobs split off this one, cancelled ones left out. */
  splitJobs: Schema.Array(Schema.Int),
  /** The job this one was merged into (`mergeWorksOrders`), which cancelled it. */
  mergedInto: Schema.NullOr(Schema.Int),
  /** The board sheet, sixteenths of an inch; null when the spec does not say. */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /**
   * The box's length and width panels, sixteenths, for the machines' panel limits; null when
   * the job is not a box with depth (a pad, a sheet, a bought-in item).
   */
  panelLength16ths: Schema.NullOr(Schema.Int),
  panelWidth16ths: Schema.NullOr(Schema.Int),
  /** Blanks on a sheet: number out across the deckle times along the chop (1 without a spec). */
  numberUp: PositiveInt,
  /**
   * The blanks laid out on the sheet without trim (blank times number out), sixteenths, for a
   * machine's non-die-cut trim; null when the spec has no blank.
   */
  blanksWidth16ths: Schema.NullOr(Schema.Int),
  blanksLength16ths: Schema.NullOr(Schema.Int),
  /** Blanks across the deckle (1 without a spec), for the knives a machine sets. */
  numberOutDeckle: PositiveInt,
  /** Cross (slotter) score lines on the blank, for the tools a machine sets; 0 when none. */
  crossScoreLines: NonNegativeInt,
  /** Of those, the lines scored from the other side, for the reverse tools it sets; 0 when none. */
  reverseScoreLines: NonNegativeInt,
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /** The sample request's notes, as they are now; empty for a job that makes no sample. */
  sampleNotes: Schema.String,
  /**
   * Board that came for the job but is not what was ordered (another size or grade), a row a
   * receipt line: it does not count for the job until somebody accepts it
   * (`acceptReceivedBoard`).
   */
  setAsideBoard: Schema.Array(SetAsideBoard),
  /** The job's last step still to do is planned after the job is due; null when it is in time. */
  lateFinish: Schema.optionalKey(Schema.NullOr(LateFinish)),
  operations: Schema.Array(JobOperation),
  bookings: Schema.Array(ProductionBooking),
  materialIssues: Schema.Array(MaterialIssue),
  receipts: Schema.Array(JobReceipt),
  pallets: Schema.Array(WorksOrderPallet),
  leftovers: Schema.Array(JobLeftover),
  /**
   * The job's spec names a board (mill or stock sheet), so production cannot be booked
   * until board is issued. False for bought-in and labour-only jobs, and for jobs brought
   * over from OrderlineBOX (their board was issued there).
   */
  needsBoard: Schema.Boolean,
  /** The stock sheet the spec names, if any. */
  boardPartId: Schema.NullOr(RowId),
  /** How many go on a full pallet, from the spec; 0 when it does not say. */
  palletQty: NonNegativeInt,
  /** The spec's pallet type, if any. */
  palletTypeCode: Schema.NullOr(Schema.String),
  /** Board (and roll) issued to the job, net of returns. */
  boardIssuedQty: Schema.Number,
  /**
   * When a booking said all the job's board has been used ("Material issue complete",
   * `BookProductionInput.materialIssueComplete`): no more is to be issued, so none shows as
   * still to issue. Null until then.
   */
  boardIssueCompletedAt: Schema.NullOr(Schema.Date),
  /**
   * Sheets of board the job needs: the quantity (times pieces per box) over the number up,
   * rounded up, with no overs, plus the second component's sheets when the spec has one, plus
   * one inner-sleeve sheet a box on a laminated job. Null when
   * the job needs no board (`needsBoard` false). Still to issue is this less `boardIssuedQty`.
   */
  boardRequiredQty: Schema.NullOr(NonNegativeInt),
  /**
   * Of `boardRequiredQty`, the sheets of the job's own board that are ordered because the stock
   * sheets a board decision chose make too few. 0 for any other job. They get no overage.
   */
  boardRestQty: NonNegativeInt,
  /**
   * The job's board is cut from stock sheets (the spec's stock sheet, or a board decision's):
   * the standard overage it is issued with, percent (Setup > Company). Null when its board is bought for
   * it, which is ordered at the sheets it needs, or it needs none.
   */
  stockBoardOveragePct: Schema.NullOr(Schema.Number),
  /**
   * The overage, percent, the job's board is issued with: what whoever last issued it chose, else
   * the standard (`stockBoardOveragePct`). 0 for none, and for board that is not stock board.
   */
  boardOveragePct: Schema.Number,
  /**
   * The sheets to issue in all: `boardRequiredQty` with `boardOveragePct` on what comes from stock
   * (`boardToIssue`). Null when the job needs no board. Issued beyond this is over.
   */
  boardTargetQty: Schema.NullOr(NonNegativeInt),
  /** How the job's blanks lie on board, for `boardUse`. Null when the job needs no board. */
  boardLayout: Schema.NullOr(JobBoardLayout),
  /** Finished stock of the job's part on pallets allocated to the job. */
  onHandQty: Schema.Number,
  /** The order line's status; null for a stock job. */
  orderLineStatus: Schema.NullOr(Schema.String),
  /** The order line's quantity still to despatch, call-offs included (0 once closed). */
  orderLineOutstandingQty: Schema.Number,
  /** Null for staff who may not see costs. */
  costs: Schema.NullOr(JobCosts),
  /**
   * What it sells for against what it costs. Null for a job with no sale of its own (stock, a
   * sample, a kit's component, a make-only line), and for staff who may not see both selling
   * prices and costs.
   */
  margin: Schema.optionalKey(Schema.NullOr(JobMargin)),
  /**
   * Stock on hand beyond what the order line still has to despatch: what completing or closing
   * out the job clears. 0 for a stock job.
   */
  leftoverQty: Schema.Number,
  /**
   * Why the job was completed with its board not issued or nothing booked; empty when it was
   * not (or once it is reopened).
   */
  completionReason: Schema.String,
  /**
   * Nothing has been booked on the job: no production or time, no outwork back, no finished
   * stock. Completing it then needs a reason, as it does when its board was never issued
   * (`needsBoard` with no `boardIssuedQty`). False for a job brought over from OrderlineBOX.
   */
  nothingBooked: Schema.Boolean,
  /**
   * Board and roll still on pallets held for the job (bought or received for it, or returned
   * to its pallet). Completing the job by hand puts it back to free stock.
   */
  heldBoardQty: Schema.Number,
  /** BOLs that shipped the job's order line, not cancelled, oldest first; none for a stock job. */
  despatches: Schema.Array(
    Schema.Struct({ despatchNo: Schema.Int, despatchDate: IsoDate, quantity: Schema.Number }),
  ),
}) {}

// ---------------------------------------------------------------------------------------
// Job sheet (the production docket)

/**
 * The five docket layouts the floor works from: a box (slotted or folded), a laminated job,
 * a labour (hand work) job, a pad or die-cut sheet, and a partition. `getJobSheet` picks
 * one from the spec and route; the print page can switch it.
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
  /** The outside process in words, when a supplier does the step. */
  outsideProcess: Schema.NullOr(Schema.String),
  /** The outer box, or a laminated box's inner sleeve. */
  piece: SpecRoutePiece,
}) {}

/**
 * The order sheet the job's board is bought as, when it holds more than one press sheet or has
 * extra trim for cutting down (Trello card 101). Sizes in sixteenths.
 */
export const JobSheetOrderSheet = Schema.Struct({
  sheetDeckle16ths: Sixteenths,
  sheetChop16ths: Sixteenths,
  /** Press sheets across and along one order sheet. */
  across: PositiveInt,
  along: PositiveInt,
  /** Order sheets the quantity needs, no overs: press sheets over across × along. */
  sheets: NonNegativeInt,
});
export type JobSheetOrderSheet = typeof JobSheetOrderSheet.Type;

/** The board the job runs on and how much of it the quantity needs. */
export class JobSheetBoard extends Schema.Class<JobSheetBoard>("JobSheetBoard")({
  /** `stock`: a stocked board sheet; `mill`: a grade bought for the job. */
  source: Schema.Literals(["stock", "mill"]),
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** The stock board part, e.g. "ECT 32 C-0244x1004". */
  partNo: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /**
   * The press sheet, sixteenths (the sheet the machine runs): the one recorded on the item, the
   * stock sheet, or blank x number out plus trim. 0 = unknown.
   */
  sheetDeckle16ths: Sixteenths,
  sheetChop16ths: Sixteenths,
  /** Blanks per press sheet (number out deckle x chop). */
  numberUp: PositiveInt,
  /** Press sheets: ceil(quantity x pieces per box / numberUp), no overs. */
  sheetsRequired: NonNegativeInt,
  /**
   * The order sheet, when it is not the press sheet: several press sheets on one, cut down
   * before the job runs. Absent when the board is bought as the press sheet.
   */
  orderSheet: Schema.optionalKey(JobSheetOrderSheet),
  /**
   * Set when the stock sheets decided for the job make too few of it: the item's own board that
   * makes the rest, as Board to order lists it.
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
  /** Square feet of one sheet (the press sheet). */
  sheetFt2: Schema.Number,
  /** Square feet of the board bought: the order sheets when there is one, else the sheets. */
  totalFt2: Schema.Number,
  /**
   * Thousands of square feet of the sheets required (`boardMsf`), to three places: what Board
   * to order and the board PO count for the same sheets.
   */
  msf: Schema.Number,
  /**
   * The linerboard combination to check the board received against: the item's own, else the
   * grade's; null when neither has one.
   */
  boardCombination: Schema.NullOr(BoardCombination),
}) {}

/** A purchase order line raised for the job (its board). */
export class JobSheetBoardOrder extends Schema.Class<JobSheetBoardOrder>("JobSheetBoardOrder")({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** The board part's sheet size, when the line is for a board part. */
  sheetDeckle16ths: Schema.NullOr(Sixteenths),
  sheetChop16ths: Schema.NullOr(Sixteenths),
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  status: Schema.String,
}) {}

/**
 * A purchase order on which a supplier makes or ships the job's goods: a step done outside
 * (`outwork`) or the whole item bought in (`whole_item`). Supplier pallet labels name it.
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

/** A document attached to the job's spec that the job sheet reminds staff of (PCKt001g). */
export class JobSheetDocument extends Schema.Class<JobSheetDocument>("JobSheetDocument")({
  reference: Schema.String,
  url: Schema.String,
  notes: Schema.String,
}) {}

/** One component of a kit, as the kit's job sheet lists it. */
export const JobSheetKitComponent = Schema.Struct({
  partNo: Schema.String,
  description: Schema.String,
  qtyPerKit: Schema.Number,
  /** For every kit the job makes. */
  requiredQty: Schema.Number,
  boughtIn: Schema.Boolean,
  /** The jobs making it for this kit. */
  woNos: Schema.Array(Schema.Int),
  /** Purchase orders it is bought on for this kit. */
  poNos: Schema.Array(Schema.Int),
  /** Held in stock for the kit now, and where. */
  onHandQty: Schema.Number,
  locations: Schema.Array(Schema.String),
});
export type JobSheetKitComponent = typeof JobSheetKitComponent.Type;

/** Everything the job sheet prints for one works order. */
export class JobSheet extends Schema.Class<JobSheet>("JobSheet")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  /** The layout suggested by the spec and route. */
  docketType: DocketType,
  /**
   * Blanks one box takes: the quantity of the style's first component, so 2 for a two-piece
   * box (two half-blanks make one box), else 1.
   */
  piecesPerBox: PositiveInt,
  /**
   * The style's second component, when the spec records its blank (OrderlineBOX `dimwidth2`,
   * `dimlength2`, `nodecal2`, `nochop2`): its blank and number out, its pieces a box (the
   * component's quantity), the sheet that number out makes (no trim) and the sheets the job
   * needs of it. Null for a one-component box or one without that blank.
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
      /** Thousands of square feet of those sheets (`boardMsf`), to three places. */
      msf: Schema.Number,
    }),
  ),
  /**
   * A partition's pieces and how they are cut (Trello card 121): the docket lists each piece
   * and the sheets it is cut from. Null for anything else.
   */
  partition: Schema.NullOr(SpecPartition),
  quantity: Schema.Number,
  dueOn: IsoDate,
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  /**
   * The earlier printed copy this sheet replaces, void since the job changed
   * (`WorksOrder.jobSheetVoidNote`); empty when none.
   */
  jobSheetVoidNote: Schema.String,
  createdAt: Schema.Date,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  orderDate: Schema.NullOr(IsoDate),
  /** The line's customer PO, or the order's. */
  customerPo: Schema.String,
  deliveryRef: Schema.String,
  orderInstructions: Schema.String,
  /**
   * The order line's flags (all false for a job with no order line): exactly the quantity
   * ordered, disposable pallets, V on flats. Printed at the top of the sheet.
   */
  exactQty: Schema.Boolean,
  disposablePallets: Schema.Boolean,
  vOnFlats: Schema.Boolean,
  /** Printed beside the title. */
  rush: Schema.optionalKey(Schema.Boolean),
  /** A kit's components, in the kit's order; empty for any other job. */
  kitComponents: Schema.optionalKey(Schema.Array(JobSheetKitComponent)),
  /** The kit a component's job is for; null for any other job. */
  kitOf: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        woNo: Schema.Int,
        partNo: Schema.String,
        description: Schema.String,
        /** Kits the kit job makes. */
        quantity: Schema.Number,
        dueOn: IsoDate,
        /** The order line the kit is for; null for a kit made for stock. */
        orderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
        lineNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      }),
    ),
  ),
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  invoiceAddress: Schema.NullOr(PrintedAddress),
  /** The order's delivery address, else the spec's; null means the invoice address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  customerRef: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  styleDescription: Schema.String,
  /** The board's flute. */
  fluteCode: Schema.NullOr(Schema.String),
  /** The style's, which should be the same (`fluteMismatch`); null when it is not corrugated. */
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
   * False when no step of the job is known to die cut: each is here, and none is on a machine set
   * up as a die cutter. Absent when the item is not die cut.
   */
  dieCutStep: Schema.optionalKey(Schema.Boolean),
  /**
   * With `dieCutStep` false, the machines on the route with nothing filled in for what they can
   * do (Setup, Machines): one of them may die cut, and nobody can tell from here.
   */
  dieCutUnknown: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * The die's finished size on the item (every piece it cuts, edge to edge, without the trim)
   * and the number out it cuts, width × length; null when the item has no die size. The job may
   * run another number out when its board was moved to a stock sheet.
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
  /** Where the die is kept, from the tool locations; null if not recorded. */
  dieLocation: Schema.NullOr(Schema.String),
  printed: Schema.Boolean,
  printMethod: Schema.NullOr(Schema.String),
  printRef: Schema.String,
  /** Where the print plate is kept; null if not recorded. */
  plateLocation: Schema.NullOr(Schema.String),
  /**
   * The tooling register's die and plate set the item names (not retired), whose files (CAD
   * drawings, proofs) the shop floor opens with the job's; null when the register has none.
   */
  dieToolingId: Schema.optionalKey(Schema.NullOr(RowId)),
  plateToolingId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** When the item version the job makes was made, so the floor can tell an older CAD. */
  versionCreatedAt: Schema.optionalKey(Schema.NullOr(Schema.Date)),
  /** The item's flags (Setup > Item flags), printed with their names. */
  flagIds: Schema.optionalKey(FlagIds),
  colours: Schema.Array(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  palletTypeDescription: Schema.String,
  palletQty: NonNegativeInt,
  bundled: Schema.Boolean,
  bundleQty: NonNegativeInt,
  /**
   * How the spec says the pallets are packed (OrderlineBOX's packing fields): the quantity per
   * pallet is the customer's and fixed, labels and straps per pallet (0 when not said), the
   * tallest a pallet may be (0 for no limit), overhang allowed, shrink wrap, shroud.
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
  /** Hand holes in the blank: none, full cut, cut and creased, or slits. */
  handHoles: Schema.Literals(["none", "full_cut", "cut_and_creased", "slits"]),
  /**
   * What the item has no record of. Without its `pieces` the sheets a partition needs are not
   * known, so `board` counts none (0) unless a board decision chose them.
   */
  gaps: Schema.Array(ItemGap),
  board: Schema.NullOr(JobSheetBoard),
  /**
   * The overage, percent, the job's stock board is issued with on top of `board.sheetsRequired`
   * (`WorksOrder.boardOveragePct`); 0 when its board is bought for it or none was chosen.
   */
  boardOveragePct: Schema.Number,
  boardOrders: Schema.Array(JobSheetBoardOrder),
  /** Purchase orders on which a supplier makes or ships the job's goods (not its board). */
  supplierOrders: Schema.Array(JobSheetSupplierOrder),
  /**
   * A laminated box's inner sleeve: its board, and its own blank and cross scores when the spec
   * gives it a size of its own (0 and empty when it is the outer's size and scores:
   * `innerSleeveOf`). Null when the spec has no inner sleeve.
   */
  innerSleeve: Schema.NullOr(
    Schema.Struct({
      board: Schema.NullOr(JobSheetBoard),
      blankWidth16ths: Schema.Int,
      blankLength16ths: Schema.Int,
      crossScores16ths: Schema.Array(Schema.Int),
      /** Sleeves glued in one box. */
      piecesPerBox: Schema.Int,
    }),
  ),
  /** Board and material issued to the job so far, net of returns (not ink). */
  issuedQty: Schema.Number,
  operations: Schema.Array(JobSheetOperation),
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /** The sample the job makes, and its request's notes (null and empty for other jobs). */
  sample: Schema.NullOr(JobSample),
  sampleNotes: Schema.String,
  /** Finished pallets the job has made so far (for pallet labels). */
  pallets: Schema.Array(WorksOrderPallet),
  /** Documents attached to the spec marked "remind on job sheet" (PCKt001g), oldest first. */
  documents: Schema.Array(JobSheetDocument),
}) {}

/**
 * A job made for a sales order line, as the order's Lines panel shows it: where the job has
 * got and whether its sheet has gone to the floor. The line's own job, and for a kit line
 * also its components' jobs (`kitWoNo` set). Anyone who can see the order can read it.
 */
export class OrderLineJob extends Schema.Class<OrderLineJob>("OrderLineJob")({
  woNo: Schema.Int,
  /** The order line the job is for (a kit component's: its kit's line). */
  salesOrderLineId: RowId,
  /** A kit component's job: the kit job it makes the component for. */
  kitWoNo: Schema.NullOr(Schema.Int),
  /** A job split off the line's own (`splitWorksOrder`): that job. */
  splitFrom: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  status: WorksOrderStatus,
  quantity: Schema.Number,
  dueOn: IsoDate,
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  /** Machine of the first step not done; "outwork" when a supplier does it; null when none is left. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** That machine's description; null for outwork, no step, or a machine with none. */
  nextMachineName: Schema.NullOr(Schema.String),
  /** That step has begun: work is booked on it, a timer is on it, or it is out at the supplier. */
  nextStarted: Schema.Boolean,
  /** The job has a route (at least one step). */
  hasRoute: Schema.Boolean,
  /** With no route on purpose: a piece bought cut to size, ready for the next job. */
  boughtToSize: Schema.Boolean,
  /** Good quantity booked on the job's last step: what it has made. */
  madeQty: Schema.Number,
  /** Quantity booked to stock, net of reversals. */
  bookedToStockQty: Schema.Number,
  /** Where the job's board is (`jobBoardStatus`). */
  boardState: JobBoardState,
  /** Earliest due date of the board still on order; null when none is. */
  boardDueOn: Schema.NullOr(IsoDate),
  /**
   * The day the last of the board on order is expected, when that is after the order line is due;
   * null otherwise.
   */
  boardAfterLineDue: Schema.NullOr(IsoDate),
  /** The job's last step still to do is planned after the job is due; null when it is in time. */
  lateFinish: Schema.optionalKey(Schema.NullOr(LateFinish)),
  /**
   * The machine of the job's last step is closed on its due date (the plant, for a job with no step
   * of ours), by the calendar planning goes by: a holiday, or a day outside the working week.
   */
  dueClosed: Schema.optionalKey(Schema.NullOr(Schema.Literals(["closed", "holiday"]))),
  /** That machine's name when the plant itself works that day; null otherwise. */
  dueClosedMachine: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The order line has shipped in full, whatever became of the job. */
  orderShipped: Schema.optionalKey(Schema.Boolean),
}) {}

export const MarkJobSheetsPrintedInput = Schema.Struct({
  woNos: Schema.Array(PositiveInt).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  ),
});
export type MarkJobSheetsPrintedInput = typeof MarkJobSheetsPrintedInput.Type;

export const OrderJobSheetInput = Schema.Struct({ orderNo: PositiveInt, woNo: PositiveInt });
export type OrderJobSheetInput = typeof OrderJobSheetInput.Type;

/**
 * What the board shows of the job besides its order: whether it makes a sample, the
 * operation's place in its route, and the job's previous operation still to do, which
 * should run first. Null when there is none (or, for the date, when it is not planned yet). For
 * a step done outside, "outwork" and the day it is due back.
 */
const PreviousOperationFields = {
  previousMachineCode: Schema.NullOr(Schema.String),
  previousPlannedOn: Schema.NullOr(IsoDate),
  step: Schema.optionalKey(JobStep),
  /** The sample the job makes; null (or absent) for every other job. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  /** Why the job is on hold; null (or absent) when it is not. */
  hold: Schema.optionalKey(Schema.NullOr(JobHold)),
  /** Its CAD is marked ready; null (or absent) when it is not. */
  cadReady: Schema.optionalKey(Schema.NullOr(JobCadReady)),
  /** Rush: its order line is, its kit is, or it was marked itself. */
  rush: Schema.optionalKey(Schema.Boolean),
  /** The job makes goods again: raised from a return, or linked to a complaint as its redo. */
  redo: Schema.optionalKey(Schema.Boolean),
  /** The order line the job is for has shipped in full, so there may be nothing left to make. */
  orderShipped: Schema.optionalKey(Schema.Boolean),
};

/**
 * The board sheet the job runs on, sixteenths of an inch: the spec's stock sheet, else its
 * blank times the number out plus trim. Null when the spec does not say.
 */
const SheetFields = {
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
};

/** One planned operation on the machine schedule. */
export class ScheduledOperation extends Schema.Class<ScheduledOperation>("ScheduledOperation")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: IsoDate,
  sequenceOnDay: Schema.NullOr(Schema.Int),
  dateLocked: Schema.Boolean,
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  /** Hours still to do; 0 once it is done. */
  estimatedHours: Schema.Number,
  /** Hours for the whole step, whatever is booked on it already. */
  wholeHours: Schema.optionalKey(Schema.Number),
  /** Blanks per hour the step is planned at; 0 when none is set, so its run has no hours. */
  runSpeed: Schema.optionalKey(Schema.Number),
  completedAt: Schema.NullOr(Schema.Date),
  jobStatus: WorksOrderStatus,
  jobDueOn: IsoDate,
  /** Planned after the job's due date. */
  late: Schema.Boolean,
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The job is open and its customer is on stop. Absent for staff without `contacts.view`. */
  customerOnStop: Schema.optionalKey(Schema.Boolean),
  partNo: Schema.String,
  description: Schema.String,
  ...PreviousOperationFields,
  ...SheetFields,
  /** The customer's own reference for the part; empty with none. */
  customerRef: Schema.optionalKey(Schema.String),
  /** The job's board and where it is; null when its spec names no board. */
  board: Schema.optionalKey(Schema.NullOr(JobBoard)),
  /** The job's machines in route order, e.g. "JLP GL1" (OrderlineBOX's route text). */
  route: Schema.optionalKey(Schema.String),
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
}) {}

/**
 * An operation of an open job that nobody has planned yet: the planning board's drawer.
 * New jobs are planned on their suggested days as they are made; an operation lands here when
 * it is unplanned, or its job had no route then. The planner drags it onto a machine and day.
 */
export class UnplannedOperation extends Schema.Class<UnplannedOperation>("UnplannedOperation")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  estimatedHours: Schema.Number,
  /** Blanks per hour the step is planned at; 0 when none is set, so its run has no hours. */
  runSpeed: Schema.optionalKey(Schema.Number),
  /** Whether the job's board is in; null when it needs none. */
  board: Schema.optionalKey(Schema.NullOr(JobBoard)),
  jobStatus: WorksOrderStatus,
  jobDueOn: IsoDate,
  jobSheetPrinted: Schema.Boolean,
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The job is open and its customer is on stop. Absent for staff without `contacts.view`. */
  customerOnStop: Schema.optionalKey(Schema.Boolean),
  partNo: Schema.String,
  description: Schema.String,
  ...PreviousOperationFields,
  ...SheetFields,
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
}) {}

/** One operator on one machine's crew for a week. */
export class CrewAssignment extends Schema.Class<CrewAssignment>("CrewAssignment")({
  machineCode: Schema.String,
  operatorCode: Schema.String,
  operatorName: Schema.String,
}) {}

/** Who runs which machine in the week that starts on Monday `weekOf`. */
export class WeekCrew extends Schema.Class<WeekCrew>("WeekCrew")({
  weekOf: IsoDate,
  assignments: Schema.Array(CrewAssignment),
}) {}

/**
 * The machine an operator usually runs, for the daily tasks sheet: the planning line they
 * booked work on on the most days in the 13 weeks to a day, else the one they were crewed on
 * for the most weeks in the 26 weeks to it.
 */
export class UsualMachine extends Schema.Class<UsualMachine>("UsualMachine")({
  operatorCode: Schema.String,
  machineCode: Schema.String,
  /** Worked out from production bookings, or from the weekly crew when they booked none. */
  source: Schema.Literals(["bookings", "crew"]),
}) {}

/** Free text on the daily tasks sheet: short, as a line on paper is. */
const SheetText = Schema.String.check(Schema.isMaxLength(2000));
const SheetId = Schema.String.check(Schema.isMaxLength(40));

/**
 * A job put on a line by hand from the jobs due soon, as it was when it was put there: job
 * number, item, due date, route and quantity.
 */
export const DailySheetJob = Schema.Struct({
  id: SheetId,
  woNo: Schema.Int,
  partNo: SheetText,
  dueOn: IsoDate,
  /** The job's machines in route order, e.g. "JLP GL1". */
  route: SheetText,
  quantity: Schema.Number,
});
export type DailySheetJob = typeof DailySheetJob.Type;

/** One machine an employee runs on the day, its jobs, and a note. */
export const DailySheetLine = Schema.Struct({
  id: SheetId,
  machine: SheetText,
  /** Typed by hand; null follows the machine's run order on the day. */
  order: Schema.NullOr(SheetText),
  note: SheetText,
  /** Jobs put on the line by hand, after its run order; none when absent. */
  jobs: Schema.optionalKey(Schema.Array(DailySheetJob).check(Schema.isMaxLength(100))),
});
export type DailySheetLine = typeof DailySheetLine.Type;

/** An employee and the machines they run, a line each. */
export const DailySheetPerson = Schema.Struct({
  id: SheetId,
  operator: SheetText,
  /** Temp labour ("Temp 1", or their name once known) rather than one of the staff. */
  temp: Schema.optionalKey(Schema.Boolean),
  lines: Schema.Array(DailySheetLine).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type DailySheetPerson = typeof DailySheetPerson.Type;

/**
 * Temp labour on a machine as a count; `people` is typed ("2", "2-3"). Sheets kept before
 * temps became rows of their own; the sheet now turns these into "Temp 1", "Temp 2", … rows.
 */
export const DailyTempLabour = Schema.Struct({
  id: SheetId,
  machine: SheetText,
  people: SheetText,
  note: SheetText,
});
export type DailyTempLabour = typeof DailyTempLabour.Type;

export const DailyListItem = Schema.Struct({ id: SheetId, text: SheetText });
export type DailyListItem = typeof DailyListItem.Type;

/**
 * The daily tasks sheet as it was last changed: who does what, temp labour, the jobs to keep
 * on track and what not to forget. It never changes the plan or the crew.
 */
export const DailySheet = Schema.Struct({
  people: Schema.Array(DailySheetPerson).check(Schema.isMaxLength(300)),
  temp: Schema.Array(DailyTempLabour).check(Schema.isMaxLength(100)),
  track: Schema.Array(DailyListItem).check(Schema.isMaxLength(200)),
  reminders: Schema.Array(DailyListItem).check(Schema.isMaxLength(200)),
});
export type DailySheet = typeof DailySheet.Type;

/** A day's daily tasks sheet, and the one the next is started from. */
export class DailyTasks extends Schema.Class<DailyTasks>("DailyTasks")({
  day: IsoDate,
  /** Null until somebody changes the day's sheet. */
  sheet: Schema.NullOr(DailySheet),
  updatedAt: Schema.NullOr(Schema.Date),
  updatedBy: Schema.NullOr(Schema.String),
  /** The latest sheet kept for a day in the two weeks before: a new sheet starts from it. */
  previous: Schema.NullOr(Schema.Struct({ day: IsoDate, sheet: DailySheet })),
}) {}

export const SaveDailyTasksInput = Schema.Struct({
  day: IsoDate,
  sheet: DailySheet,
  /**
   * The kept sheet's `updatedAt` these changes were made on, null for none kept: refused if
   * somebody has changed the day's sheet since. Without it the sheet replaces whatever is kept.
   */
  was: Schema.optionalKey(Schema.NullOr(Schema.Date)),
});

/** An outstanding job due soon, for the daily tasks sheet to put on someone's line. */
export class UpcomingJob extends Schema.Class<UpcomingJob>("UpcomingJob")({
  woNo: Schema.Int,
  partNo: Schema.String,
  dueOn: IsoDate,
  /** The job's machines in route order, e.g. "JLP GL1"; empty with no route. */
  route: Schema.String,
  quantity: Schema.Number,
  /** Where the job is now: the machine of its first step not done. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Earliest planned date of a step not done; null when none is planned. */
  plannedOn: Schema.NullOr(IsoDate),
}) {}

/** The most jobs `upcomingJobs` lists. */
export const UPCOMING_JOBS_LIMIT = 300;
export type SaveDailyTasksInput = typeof SaveDailyTasksInput.Type;

/** One machine's load on one day. */
export class MachineDayLoad extends Schema.Class<MachineDayLoad>("MachineDayLoad")({
  machineCode: Schema.String,
  day: IsoDate,
  operationCount: NonNegativeInt,
  plannedHours: Schema.Number,
  /** Working hours of the machine that day (0 = closed). */
  capacityHours: Schema.Number,
  /** A catch-up or overtime day: plannable by hand, left out of suggestions. */
  catchUp: Schema.Boolean,
}) {}

// ---------------------------------------------------------------------------------------
// Working week, planning settings and suggested dates

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export const IsoWeekday = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 7 })),
);
const DayHours = Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 24 })));

/**
 * A weekday's working hours: the company's (`machineCode` null) or one machine's, which
 * overrides the company's for that weekday. A dated calendar day overrides both.
 */
export class WorkingWeekDay extends Schema.Class<WorkingWeekDay>("WorkingWeekDay")({
  machineCode: Schema.NullOr(Schema.String),
  weekday: IsoWeekday,
  hours: Schema.Number,
  /** A catch-up or overtime day: plannable by hand, left out of suggestions. */
  catchUp: Schema.Boolean,
}) {}

export class WorkingWeek extends Schema.Class<WorkingWeek>("WorkingWeek")({
  /** The company week, Monday to Sunday. */
  company: Schema.Array(WorkingWeekDay),
  /** Machine overrides: of the machine asked for, else of every machine. */
  overrides: Schema.Array(WorkingWeekDay),
}) {}

export const SetWorkingWeekDayInput = Schema.Struct({
  /** Omit for the company week. */
  machineCode: Schema.optionalKey(JobMachineCode),
  weekday: IsoWeekday,
  hours: DayHours,
  /** Needs hours above 0. Default false. */
  catchUp: Schema.optionalKey(Schema.Boolean),
});
export type SetWorkingWeekDayInput = typeof SetWorkingWeekDayInput.Type;

export class PlanningSettings extends Schema.Class<PlanningSettings>("PlanningSettings")({
  /** Working days between a suggested plan's finish and the due date. */
  bufferDays: Schema.Int,
  /**
   * The plant's working days before the customer's due date that a job with nothing planned
   * (and no board required date) needs its board: Board to order's and Board decisions'
   * estimated "Board needed by".
   */
  boardLeadDays: Schema.Int,
}) {}

const SettingDays = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 30 })));

/** What to change; a setting left out stays as it is. */
export const UpdatePlanningSettingsInput = Schema.Struct({
  bufferDays: Schema.optionalKey(SettingDays),
  boardLeadDays: Schema.optionalKey(SettingDays),
});
export type UpdatePlanningSettingsInput = typeof UpdatePlanningSettingsInput.Type;

/**
 * A suggested day for an unplanned operation, worked back from the job's due date less the
 * planning buffer through each later operation's working days on its machine.
 */
export class PlanSuggestion extends Schema.Class<PlanSuggestion>("PlanSuggestion")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  jobDueOn: IsoDate,
  /** The day to plan it on. */
  suggestedOn: IsoDate,
  /** The latest start that still meets the due date with the buffer; may be in the past. */
  latestStart: IsoDate,
  /** The latest start is already past, so the job is suggested from today instead. */
  late: Schema.Boolean,
  /** Planned as suggested, the job's last operation still finishes after the due date. */
  finishesAfterDue: Schema.Boolean,
  /** Machine hours: setup plus the remaining quantity at the run speed. */
  machineHours: Schema.Number,
  /** Normal working days it runs over on its machine. */
  days: PositiveInt,
}) {}

/**
 * One outstanding operation on a machine's list of jobs (Bookings By Machine / Jobs By
 * Machine): planned on or before the date asked for, arrears included, not ticked complete
 * and not fully booked.
 */
export class MachineJob extends Schema.Class<MachineJob>("MachineJob")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: IsoDate,
  sequenceOnDay: Schema.NullOr(Schema.Int),
  /** The job's due date: the date the customer needs it. */
  jobDueOn: IsoDate,
  jobStatus: WorksOrderStatus,
  jobSheetPrinted: Schema.Boolean,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  /** The spec's customer reference; empty when it has none. */
  customerRef: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  /** The order line's quantity; the job's for a stock job. */
  orderQty: Schema.Number,
  plannedQty: Schema.Number,
  loadedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  bookable: Schema.Boolean,
  estimatedHours: Schema.Number,
  /** Blanks per hour the step is planned at; 0 when none is set, so its run has no hours. */
  runSpeed: Schema.optionalKey(Schema.Number),
  /** Its place in the job's route, and whether it is the one to run. */
  step: Schema.optionalKey(JobStep),
  /** The sample the job makes; null (or absent) for every other job. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  /** Why the job is on hold; null (or absent) when it is not. */
  hold: Schema.optionalKey(Schema.NullOr(JobHold)),
  /** Its CAD is marked ready; null (or absent) when it is not. */
  cadReady: Schema.optionalKey(Schema.NullOr(JobCadReady)),
  /** Rush: its order line is, its kit is, or it was marked itself. */
  rush: Schema.optionalKey(Schema.Boolean),
  /** The day it was raised (`WorksOrder.raisedOn`). */
  raisedOn: Schema.optionalKey(IsoDate),
}) {}

export const MachineJobsInput = Schema.Struct({
  machineCode: JobMachineCode,
  /** Operations planned on or before this day, however far back. */
  through: IsoDate,
});
export type MachineJobsInput = typeof MachineJobsInput.Type;

export class MachineSchedule extends Schema.Class<MachineSchedule>("MachineSchedule")({
  from: IsoDate,
  to: IsoDate,
  operations: Schema.Array(ScheduledOperation),
  days: Schema.Array(MachineDayLoad),
}) {}

/** The plan as it would be after some moves, none of them saved (OrderlineBOX's What If). */
export class PlanWhatIf extends Schema.Class<PlanWhatIf>("PlanWhatIf")({
  schedule: MachineSchedule,
  /** The drawer as it would be. */
  unplanned: Schema.Array(UnplannedOperation),
}) {}

// ---------------------------------------------------------------------------------------
// Inputs

const worksOrderFilters = {
  status: Schema.optionalKey(WorksOrderStatus),
  /** Open and in-progress jobs. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  customerCode: Schema.optionalKey(AccountCode),
  /** Jobs with an incomplete operation on this machine. */
  machineCode: Schema.optionalKey(JobMachineCode),
  /** Jobs whose current machine (`nextMachineCode`) is this one. */
  currentMachineCode: Schema.optionalKey(CurrentMachineFilter),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /**
   * Late on this day: needed before it, by the job's due date or, for a line called off in
   * instalments, the next of them. As the dashboard's late jobs count.
   */
  lateOn: Schema.optionalKey(IsoDate),
  /** Jobs making this item (any version), sample jobs included. */
  specNo: Schema.optionalKey(ItemNo),
  /** Outstanding job sheets: `false`. */
  jobSheetPrinted: Schema.optionalKey(Schema.Boolean),
  /**
   * Jobs with finished goods waiting to go to stock (`madeQty` above `bookedToStockQty`), or
   * a completed job with nothing in stock; not once the job's order line is closed, nor a
   * kit's assembly job, a sample's job or a job whose whole item is bought.
   */
  toBookToStock: Schema.optionalKey(Schema.Boolean),
  /**
   * `true`: open jobs whose order line has all shipped, so nothing is left to make. They are off
   * the plan and last on the tablets; completing them is all that is left. Not a job that makes
   * goods again for a return or a complaint.
   */
  shippedInFull: Schema.optionalKey(Schema.Boolean),
  /** Job number, order number, customer code or name, part number or description contains. */
  search: Schema.optionalKey(Schema.String),
  /** Latest due date first; default is earliest due first. */
  newestFirst: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
};
export const ListWorksOrdersInput = Schema.Struct({ ...worksOrderFilters, ...Paging });
export type ListWorksOrdersInput = typeof ListWorksOrdersInput.Type;

/** The Production list's figures over every job, worked out by the server. */
export class WorksOrderCounts extends Schema.Class<WorksOrderCounts>("WorksOrderCounts")({
  open: Schema.Int,
  inProgress: Schema.Int,
  /** Outstanding jobs due from `asOf` to seven days on. */
  dueThisWeek: Schema.Int,
  /** Outstanding jobs due before `asOf`. */
  late: Schema.Int,
  /** Outstanding jobs whose job sheet is not printed. */
  sheetsToPrint: Schema.Int,
  /** Jobs `toBookToStock` lists. */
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
   * Mark the job rush, or not any more. A job for an order marks its order line, and a kit's
   * component its kit, so they always agree.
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
  /** Unique in the job. */
  seq: PositiveInt,
  /**
   * Required for a step of our own. For a supplier's step, where it would run in-house: left
   * out, the machine that does that work, if we have one, stands in until somebody chooses.
   */
  machineCode: Schema.optionalKey(JobMachineCode),
  /** Machine standards are the defaults. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  setupMinutes: Schema.optionalKey(NonNegativeInt.check(atMost("minutes"))),
  runSpeed: Schema.optionalKey(NonNegative.check(atMost("speed"))),
  operators: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  /** Not on a step done outside. */
  plannedOn: Schema.optionalKey(IsoDate),
  /** An `outside_process` code when a supplier does the step. */
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Defaults to the outer. */
  piece: Schema.optionalKey(SpecRoutePiece),
});
export type AddJobOperationInput = typeof AddJobOperationInput.Type;

/**
 * The whole route of jobs that have no steps yet, in one save: open jobs of one item, planned on
 * their suggested days straight away as a new job's steps are.
 */
export const SetJobStepsInput = Schema.Struct({
  woNos: Schema.NonEmptyArray(PositiveInt).pipe(Schema.check(Schema.isMaxLength(100))),
  steps: Schema.NonEmptyArray(SpecRouteOpInput).pipe(Schema.check(Schema.isMaxLength(50))),
  /** Also the item's route, so its next jobs have them. */
  saveToItem: Schema.Boolean,
});
export type SetJobStepsInput = typeof SetJobStepsInput.Type;

export const UpdateJobOperationInput = Schema.Struct({
  operationId: RowId,
  /** Not on an operation with bookings; takes the new machine's standards unless given. */
  machineCode: Schema.optionalKey(JobMachineCode),
  /** Not changed while a timer runs on the step, nor once it has bookings. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  /**
   * The step's own setup, speed and crew; its planned day stays and its hours follow. Not
   * changed once the step has bookings.
   */
  setupMinutes: Schema.optionalKey(NonNegativeInt.check(atMost("minutes"))),
  runSpeed: Schema.optionalKey(NonNegative.check(atMost("speed"))),
  operators: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  plannedQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /**
   * An `outside_process` code sends the step out (and takes it off the plan); null brings it
   * back in-house. Not on an operation with bookings, nor once a purchase order covers it.
   */
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** With `machineCode`: figures typed for one machine are never saved on another. */
  ...Opened,
});
export type UpdateJobOperationInput = typeof UpdateJobOperationInput.Type;

export const ReorderJobOperationsInput = Schema.Struct({
  woNo: PositiveInt,
  /** Every step of the job in the order the caller saw them; `JobRouteChanged` if not so now. */
  from: Schema.NonEmptyArray(RowId),
  /** The same steps in the order they should run. */
  to: Schema.NonEmptyArray(RowId),
});
export type ReorderJobOperationsInput = typeof ReorderJobOperationsInput.Type;

/** The job's steps were added to, removed or reordered since the caller read them. */
export class JobRouteChanged extends Schema.TaggedError<JobRouteChanged>()("JobRouteChanged", {
  woNo: Schema.Int,
}) {}

/** Where the plan had a step when a change to it was begun: the change is refused if it moved since. */
export const PlannedAt = Schema.Struct({
  plannedOn: Schema.NullOr(IsoDate),
  machineCode: Schema.String,
});
export type PlannedAt = typeof PlannedAt.Type;

export const PlanOperationInput = Schema.Struct({
  operationId: RowId,
  /** Kept when the machine works that day (a catch-up day too), else moved to its next normal working day. */
  plannedOn: IsoDate,
  sequenceOnDay: Schema.optionalKey(Schema.NullOr(NonNegativeInt.check(atMost("quantity")))),
  /** Lock the date against cascades. */
  lock: Schema.optionalKey(Schema.Boolean),
  /** Move later unlocked machine operations planned before the new date (default true). */
  pushLater: Schema.optionalKey(Schema.Boolean),
  was: Schema.optionalKey(PlannedAt),
});
export type PlanOperationInput = typeof PlanOperationInput.Type;

export const ReplanWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /**
   * The day the job's first step still to do starts: kept when its machine works then (a
   * catch-up day too), else its next normal working day. Each later step goes on its
   * machine's next normal working day after the step before. Left out, the steps are worked
   * back from the job's due date, as a new job's are (`planSuggestions`): never before today.
   */
  startOn: Schema.optionalKey(IsoDate),
  /** The job's steps as the form showed them: refused if any has moved since. */
  was: Schema.optionalKey(Schema.Array(Schema.Struct({ operationId: RowId, ...PlannedAt.fields }))),
});
export type ReplanWorksOrderInput = typeof ReplanWorksOrderInput.Type;

/** `splitWorksOrder`: part of a job nothing was done on becomes a job of its own. */
export const SplitWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /** How many the new job makes; the job keeps the rest, so fewer than the job's quantity. */
  quantity: PositiveInt.check(atMost("quantity")),
  /** When the new job is due; the job's own due date when left out. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type SplitWorksOrderInput = typeof SplitWorksOrderInput.Type;

/** `mergeWorksOrders`: the jobs named are added to job `woNo` and cancelled. */
export const MergeWorksOrdersInput = Schema.Struct({
  woNo: PositiveInt,
  otherWoNos: Schema.Array(PositiveInt).check(Schema.isMinLength(1)),
});
export type MergeWorksOrdersInput = typeof MergeWorksOrdersInput.Type;

/** A job that can be merged with another (`mergeableJobs`). */
export class MergeableJob extends Schema.Class<MergeableJob>("MergeableJob")({
  woNo: Schema.Int,
  quantity: Schema.Number,
  dueOn: IsoDate,
  /** The job it was split off, if any. */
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
  machineCode: Schema.optionalKey(JobMachineCode),
  from: IsoDate,
  /** At most 92 days after `from`. */
  to: IsoDate,
  includeComplete: Schema.optionalKey(Schema.Boolean),
  /** Also the steps done that were planned from this day on, so the week shows what it finished. */
  doneFrom: Schema.optionalKey(IsoDate),
});
export type MachineScheduleInput = typeof MachineScheduleInput.Type;

export const MoveOperationInput = Schema.Struct({
  operationId: RowId,
  /**
   * The machine to run it on; omit to keep its machine. Another machine must share the
   * operation's planning resource or operation code, or be one of the current machine's kept
   * alternates (WIPm002a), and the operation must have no
   * bookings; it then takes that machine's setup, speed and crew.
   */
  machineCode: Schema.optionalKey(JobMachineCode),
  /** Kept when the machine works that day (a catch-up day too), else moved to its next normal working day. */
  plannedOn: IsoDate,
  /**
   * Place in the day's run order on the machine's planning resource, 0 = first; omit for
   * last. The other operations of that resource and day are renumbered around it.
   */
  position: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
  /** As `PlanMove.bringLater`. */
  bringLater: Schema.optionalKey(Schema.Boolean),
  was: Schema.optionalKey(PlannedAt),
});
export type MoveOperationInput = typeof MoveOperationInput.Type;

/** A Monday: the first day of a planning week. */
const WeekOf = IsoDate;

export const SetMachineCrewInput = Schema.Struct({
  weekOf: WeekOf,
  machineCode: JobMachineCode,
  /** The whole crew for the week; an empty list clears it. */
  operatorCodes: Schema.Array(Code),
  /** The crew the change was made from: refused if somebody has changed it since. */
  was: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type SetMachineCrewInput = typeof SetMachineCrewInput.Type;

export const CopyWeekCrewInput = Schema.Struct({
  fromWeek: WeekOf,
  /** Its crew is replaced by a copy of `fromWeek`'s. */
  toWeek: WeekOf,
});
export type CopyWeekCrewInput = typeof CopyWeekCrewInput.Type;

export const BookingPalletInput = Schema.Struct({
  quantity: PieceCount.check(Schema.isGreaterThan(0)),
  palletTypeCode: Schema.optionalKey(Code),
});
export type BookingPalletInput = typeof BookingPalletInput.Type;

export const BookProductionInput = Schema.Struct({
  operationId: RowId,
  goodQty: PieceCount,
  scrapQty: Schema.optionalKey(PieceCount),
  setupHours: Schema.optionalKey(NonNegative.check(atMost("hours"))),
  runHours: Schema.optionalKey(NonNegative.check(atMost("hours"))),
  downHours: Schema.optionalKey(NonNegative.check(atMost("hours"))),
  /** Why the machine stood (`downtime_reason`); only with down hours. Optional. */
  downtimeReasonCode: Schema.optionalKey(Code),
  /** Why sheets were scrapped (`waste_reason`); only with a scrap quantity. Optional. */
  wasteReasonCode: Schema.optionalKey(Code),
  /** Who ran it, or who led the crew: every booking names an `operator` code. */
  operatorCode: Code,
  /**
   * Hand work only: how many people were on the crew. A crew booking takes no hours; it is
   * costed at crew size x (good quantity / the operation's run speed) x the labour rate.
   */
  crewSize: Schema.optionalKey(PositiveInt.check(atMost("few"))),
  /**
   * Tick the operation complete with this booking. Omitted, the job's last operation
   * completes itself once its good quantity reaches the planned quantity; `false` keeps it
   * open. Completing the last operation completes the job.
   */
  completeOperation: Schema.optionalKey(Schema.Boolean),
  /**
   * All the job's board has been used ("Material issue complete"): no more is to be issued, so
   * the job stops showing board still to issue (`WorksOrder.boardIssueCompletedAt`). `false` or
   * omitted leaves it as it is.
   */
  materialIssueComplete: Schema.optionalKey(Schema.Boolean),
  /**
   * The linear feet actually used off each roll planned for the job (card 99, `jobRolls`).
   * Booking the job uses every roll planned and not yet used: at the feet given here, else at
   * the planned feet. 0 takes the roll off the plan unused.
   */
  rollUsed: Schema.optionalKey(
    Schema.Array(Schema.Struct({ planId: RowId, linFt: NonNegative.check(atMost("quantity")) })),
  ),
  /**
   * When the work was done, for paper typed in later: every report counts it on that day. Now
   * when omitted; a later day than today is refused.
   */
  bookedAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /** A retried request with the same key returns the first booking. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type BookProductionInput = typeof BookProductionInput.Type;

export const BookToStockInput = Schema.Struct({
  woNo: PositiveInt,
  quantity: PieceCount.check(Schema.isGreaterThan(0)),
  /** How the quantity is palletised (sum = quantity). Default one pallet. */
  pallets: Schema.optionalKey(Schema.Array(BookingPalletInput)),
  receivedAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /**
   * Why, when the stock is more than the job has made (its last operation's good quantity, less
   * what is already in stock), or the job has nothing booked and nothing issued. The screens
   * ask for it; the receipt keeps it.
   */
  reason: Schema.optionalKey(Schema.String),
  /** The stock location the pallets go to (a `location` code). Default WHSE. */
  locationCode: Schema.optionalKey(Code),
  /** The warehouse the pallets go to (a `warehouse` code). Default the default warehouse. */
  warehouseCode: Schema.optionalKey(Code),
  /**
   * Close-out checks (`stockBookingWarnings`): given, the booking is checked against the order
   * and the item's packing, and when `true` (it finishes the job) also against what the board
   * should give and the last-off check. Any warning then needs `reason`. Omitted, nothing is
   * checked.
   */
  final: Schema.optionalKey(Schema.Boolean),
  /** Who checked the last box off the machine (print, scores, glue, bundle count). */
  lastOffInitials: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(10))),
  /** A retried request with the same key returns the first receipt. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type BookToStockInput = typeof BookToStockInput.Type;

/**
 * One booking on a job's last step that also books its goods to stock (the old system's
 * Booking screen with Update): `stock.woNo` must be the booking's job.
 */
export const BookProductionToStockInput = Schema.Struct({
  booking: BookProductionInput,
  stock: BookToStockInput,
});
export type BookProductionToStockInput = typeof BookProductionToStockInput.Type;

/** What `bookProductionToStock` booked: the production booking and the stock receipt. */
export class ProductionToStock extends Schema.Class<ProductionToStock>("ProductionToStock")({
  booking: ProductionBooking,
  receipt: JobReceipt,
}) {}

export const ReverseJobReceiptInput = Schema.Struct({
  receiptId: RowId,
  /** Why it is reversed. */
  reason: Schema.NonEmptyString,
});
export type ReverseJobReceiptInput = typeof ReverseJobReceiptInput.Type;

export const AmendJobReceiptInput = Schema.Struct({
  receiptId: RowId,
  /**
   * The quantity the receipt should have put into stock. Less takes the difference back off
   * its pallets, from the first pallet on; more adds it to its last pallet still in stock (a
   * new pallet when none is). 0 takes all its stock back.
   */
  quantity: PieceCount,
  /** Why it is amended. */
  reason: Schema.NonEmptyString,
});
export type AmendJobReceiptInput = typeof AmendJobReceiptInput.Type;

/** At most this many lines in one batch of production bookings. */
export const MAX_BATCH_BOOKINGS = 100;

export const BookProductionBatchInput = Schema.Struct({
  /** Booked in order, each with the rules `bookProduction` applies to one. */
  bookings: Schema.NonEmptyArray(BookProductionInput).pipe(
    Schema.check(Schema.isMaxLength(MAX_BATCH_BOOKINGS)),
  ),
});
export type BookProductionBatchInput = typeof BookProductionBatchInput.Type;

/** One line of a batch: its booking, or why it was refused (the other lines still book). */
export class BatchBookingResult extends Schema.Class<BatchBookingResult>("BatchBookingResult")({
  /** The line's place in the batch, from 0. */
  index: NonNegativeInt,
  operationId: RowId,
  booking: Schema.NullOr(ProductionBooking),
  /** Null when it booked. */
  error: Schema.NullOr(Schema.String),
}) {}

/** One change to the plan, as the planning board's drag and drop makes it. */
export const PlanMove = Schema.Struct({
  operationId: RowId,
  /** As `moveOperation`: another machine on its planning resource or for its operation. */
  machineCode: Schema.optionalKey(JobMachineCode),
  /** Null takes it off the plan, back to the drawer. */
  plannedOn: Schema.NullOr(IsoDate),
  /** Place in the day's run order, 0 = first; omit for last. */
  position: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
  /**
   * Bring the job's later steps forward to follow on: each goes to its machine's next working
   * day after the step before it when that is sooner than now. A locked step stays, and nothing
   * is brought past a step with no day or one a supplier does. Default false.
   */
  bringLater: Schema.optionalKey(Schema.Boolean),
  /**
   * Where the saved plan had it when the move was tried: `applyPlanMoves` refuses if somebody
   * has moved it since. Without it the move is saved over whatever is planned.
   */
  was: Schema.optionalKey(PlannedAt),
});
export type PlanMove = typeof PlanMove.Type;

/** At most this many moves in one what-if. */
export const MAX_PLAN_MOVES = 200;

export const PlanWhatIfInput = Schema.Struct({
  from: IsoDate,
  /** At most 92 days after `from`. */
  to: IsoDate,
  /** As `MachineScheduleInput.doneFrom`. */
  doneFrom: Schema.optionalKey(IsoDate),
  /** Applied in order, each as the board would save it, then all thrown away. */
  moves: Schema.Array(PlanMove).pipe(Schema.check(Schema.isMaxLength(MAX_PLAN_MOVES))),
});
export type PlanWhatIfInput = typeof PlanWhatIfInput.Type;

export const ApplyPlanMovesInput = Schema.Struct({
  moves: Schema.NonEmptyArray(PlanMove).pipe(Schema.check(Schema.isMaxLength(MAX_PLAN_MOVES))),
});
export type ApplyPlanMovesInput = typeof ApplyPlanMovesInput.Type;

/** One step a bulk move changed: where it is now, and everything it had before. */
export const PlanUndoStep = Schema.Struct({
  operationId: RowId,
  now: PlannedAt,
  before: Schema.Struct({
    ...PlannedAt.fields,
    machineCode: JobMachineCode,
    sequenceOnDay: Schema.NullOr(NonNegativeInt),
    dateLocked: Schema.Boolean,
    operationCode: Schema.NullOr(Schema.String),
    setupMinutes: NonNegativeInt,
    runSpeed: NonNegative,
    operators: NonNegativeInt,
  }),
});
export type PlanUndoStep = typeof PlanUndoStep.Type;

/** What `applyPlanMoves` did, and what to give `undoPlanMoves` to put it all back. */
export const PlanMoved = Schema.Struct({
  /** How many of the moves asked for were made. */
  moved: Schema.Int,
  /** Every step changed, the later steps that followed included. */
  undo: Schema.Array(PlanUndoStep),
});
export type PlanMoved = typeof PlanMoved.Type;

export const UndoPlanMovesInput = Schema.Struct({
  steps: Schema.NonEmptyArray(PlanUndoStep).pipe(Schema.check(Schema.isMaxLength(5000))),
});
export type UndoPlanMovesInput = typeof UndoPlanMovesInput.Type;

export const PreviewPlanMovesInput = Schema.Struct({
  moves: Schema.NonEmptyArray(PlanMove).pipe(Schema.check(Schema.isMaxLength(MAX_PLAN_MOVES))),
});
export type PreviewPlanMovesInput = typeof PreviewPlanMovesInput.Type;

/** A step whose day a change to the plan would move, before anything is saved. */
export class PlanShift extends Schema.Class<PlanShift>("PlanShift")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  /** The machine it would run on. */
  machineCode: Schema.String,
  /** The day it is on now; null when it has none. */
  from: Schema.NullOr(IsoDate),
  /** Its place in the run order of the day it is on now, 0 = first; null when it has none. */
  fromPosition: Schema.NullOr(NonNegativeInt),
  /** The day it would go to; null when it would come off the plan. */
  to: Schema.NullOr(IsoDate),
  jobDueOn: IsoDate,
  /** One of the moves asked for; false for a step that only follows one of them. */
  asked: Schema.Boolean,
}) {}

export const PlanArrearsInput = Schema.Struct({
  /** Operations still to do planned before this day (the plan date). */
  before: IsoDate,
});
export type PlanArrearsInput = typeof PlanArrearsInput.Type;

/** The arrears as planned now, and what `undoPlanMoves` puts back. */
export const ArrearsMoved = Schema.Struct({
  moved: Schema.Array(ScheduledOperation),
  undo: Schema.Array(PlanUndoStep),
});
export type ArrearsMoved = typeof ArrearsMoved.Type;

export const RescheduleArrearsInput = Schema.Struct({
  before: IsoDate,
  /**
   * The day to move them to, on or after `before`: kept on each machine that works then, else
   * its next normal working day. Each job's later steps follow as `planOperation` pushes them.
   */
  to: IsoDate,
  /** Only these of the arrears; omit for every one. */
  operationIds: Schema.optionalKey(Schema.NonEmptyArray(RowId)),
});
export type RescheduleArrearsInput = typeof RescheduleArrearsInput.Type;

export const PlanHoursInput = Schema.Struct({
  from: IsoDate,
  /** At most 31 days after `from`. */
  to: IsoDate,
});
export type PlanHoursInput = typeof PlanHoursInput.Type;

/** One planning line on one day: the hours planned on it against the hours booked. */
export class PlanHoursDay extends Schema.Class<PlanHoursDay>("PlanHoursDay")({
  /** The machine the board plans on: the ones planned on it are added in. */
  machineCode: Schema.String,
  day: IsoDate,
  /** Steps planned that day, done or not, as the plan stands now. */
  steps: Schema.Int,
  doneSteps: Schema.Int,
  /** Crew-hours of those steps, whole, as the board counts them. */
  plannedHours: Schema.Number,
  /** Crew-hours of setup and running booked that day, whatever day the step was planned on. */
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
   * What the booking stood at, corrections included, when the new figures were typed: refused
   * if somebody has corrected it since, so two people never take the same difference off twice.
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
  machineCode: Schema.optionalKey(JobMachineCode),
  woNo: Schema.optionalKey(PositiveInt),
  operationId: Schema.optionalKey(RowId),
  /** Booking date range, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListBookingsInput = typeof ListBookingsInput.Type;

/** Sheets with an overage of `pct` percent, rounded up: 400 with 5% is 420, 401 is 422. */
export const withOverage = (sheets: number, pct: number): number =>
  pct <= 0 ? sheets : Math.ceil(Math.round(sheets * (100 + pct) * 100) / 10_000 - 1e-9);

/**
 * Sheets to issue to a job that needs `needed`, `rest` of them its own board ordered beside the
 * stock sheets chosen for it: the overage is on the stock sheets only, since ordered board comes in
 * at the sheets ordered. 150 needed with 50 of them ordered is 105 + 50 = 155 at 5%. The server
 * works out `WorksOrder.boardTargetQty` the same way.
 */
export const boardToIssue = (needed: number, rest: number, pct: number): number =>
  withOverage(needed - rest, pct) + rest;

/**
 * Material to a job. Give `partId` to issue from the part's stock as a whole: the sheets come
 * off the pallets allocated to the job first, then free pallets oldest first. Give `palletId`
 * to take them off one pallet. Exactly one of the two.
 */
export const IssueMaterialInput = Schema.Struct({
  woNo: PositiveInt,
  /** The board (or other part) to issue, from its stock. */
  partId: Schema.optionalKey(RowId),
  /** One pallet to issue from. */
  palletId: Schema.optionalKey(RowId),
  /**
   * With `partId`: the PO lot to issue from, as on the supplier's load tag (null = the PO
   * unknown lot). Omit to take the job's held sheets, then free sheets oldest PO first.
   */
  fromPoRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Sheets issued to the job. */
  quantity: Positive.check(atMost("quantity")),
  /** Of those, sheets found damaged (at most `quantity`). */
  damagedQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** Sheets short of what the stock should have held. */
  shortQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  notes: Schema.optionalKey(Schema.String),
  /**
   * Issue board other than the board the job's spec names; it is what the job is then
   * costed with. Required for board that is not the spec's.
   */
  substitute: Schema.optionalKey(Schema.Boolean),
  /** When the board went to the job; default now. Not in the future. */
  issuedAt: Schema.optionalKey(Schema.Date),
  /**
   * The overage, percent, whoever issues stock board chose: 0 (exactly what the job needs) to
   * `MAX_BOARD_OVERAGE_PCT`. Recorded on the job (`WorksOrder.boardOveragePct`). Omitted keeps
   * what the job had. It sets what is still to issue; `quantity` is not held to it.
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
   * `false` reopens the operation. Default true. Ticking the job's last operation complete
   * completes the job and ticks every operation, as booking it complete does. Refused on a kit
   * job, whose steps are done with `assembleKits`.
   */
  complete: Schema.optionalKey(Schema.Boolean),
});
export type CompleteOperationInput = typeof CompleteOperationInput.Type;

export const CompleteWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  /**
   * Where finished stock the order does not need (`WorksOrder.leftoverQty`) goes: `waste`
   * writes it off with its cost charged to the order (the default the screen offers), `stock`
   * releases it to free stock. Required when there is some.
   */
  leftover: Schema.optionalKey(LeftoverDisposition),
  /**
   * Why the job is complete though its spec's board was never issued, or nothing was booked
   * on it (no production and no finished stock). Required then; ignored otherwise.
   */
  reason: Schema.optionalKey(Schema.String),
});
export type CompleteWorksOrderInput = typeof CompleteWorksOrderInput.Type;

export const ReopenWorksOrderInput = Schema.Struct({ woNo: PositiveInt });
export type ReopenWorksOrderInput = typeof ReopenWorksOrderInput.Type;

export const PlanSuggestionsInput = Schema.Struct({
  /** One job; omit for every job with unplanned operations. */
  woNo: Schema.optionalKey(PositiveInt),
});
export type PlanSuggestionsInput = typeof PlanSuggestionsInput.Type;

export const AcceptPlanSuggestionsInput = Schema.Struct({
  /** Plans each on its current suggestion; ones no longer suggested are skipped. */
  operationIds: Schema.NonEmptyArray(RowId),
});
export type AcceptPlanSuggestionsInput = typeof AcceptPlanSuggestionsInput.Type;

// ---------------------------------------------------------------------------------------
// The group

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
  /** The Production list's figures, with `asOf` as today. */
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
  /** What the job sheet prints: the job with its order, spec, board and route. */
  Rpc.make("getJobSheet", {
    payload: WoNoPayload,
    success: JobSheet,
    error: NotFound,
  }),
  /** The jobs made for an order's lines, with their progress, board and job sheet status. */
  Rpc.make("listOrderLineJobs", {
    /** `asOf`: today, to tell board on order from board late. */
    payload: { orderNo: PositiveInt, asOf: IsoDate },
    success: Schema.Array(OrderLineJob),
  }),
  /**
   * A job's sheet seen from its sales order (`orders.view`): the same sheet as `getJobSheet`,
   * for a job made for one of the order's lines. Reading it records nothing.
   */
  Rpc.make("getOrderJobSheet", {
    payload: OrderJobSheetInput,
    success: JobSheet,
    error: NotFound,
  }),
  Rpc.make("markJobSheetPrinted", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Records that the sheets of several jobs went to the floor, all in one go: leaving the page
   * while they are recorded misses none. A cancelled job, or one that is gone, is left out and
   * named in `refused`.
   */
  Rpc.make("markJobSheetsPrinted", {
    payload: MarkJobSheetsPrintedInput,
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
   * Puts the job's steps in another order, all at once. Steps with work booked, timed, sent or
   * received, or ticked complete, stay where they are and nothing goes ahead of them; steps on a
   * purchase order keep their order among themselves. Planned days follow the new order.
   */
  Rpc.make("reorderJobOperations", {
    payload: ReorderJobOperationsInput,
    /** The job's operations after the change. */
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, JobRouteChanged]),
  }),
  Rpc.make("planOperation", {
    payload: PlanOperationInput,
    /** The job's operations after the change. */
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Re-plans the job's dates from `startOn` (OrderlineBOX's planned-date change on the job
   * screen), or back from its due date without one: every in-house step still to do, in order. Locked dates stay and the steps after
   * them follow on; steps done outside keep their purchase order dates.
   */
  Rpc.make("replanWorksOrder", {
    payload: ReplanWorksOrderInput,
    /** The job's operations after the change. */
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("machineSchedule", {
    payload: MachineScheduleInput,
    success: MachineSchedule,
    error: ValidationFailed,
  }),
  /**
   * A machine's outstanding operations planned on or before `through`, arrears included, in
   * plan order: with loaded quantity, whether each is bookable, and the customer's PO and
   * reference.
   */
  Rpc.make("machineJobs", {
    payload: MachineJobsInput,
    success: Schema.Array(MachineJob),
    error: NotFound,
  }),
  /** The planning board's drag and drop: machine, day and place in the day's run order. */
  Rpc.make("moveOperation", {
    payload: MoveOperationInput,
    /** The job's operations after the change. */
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * What the plan would be after `moves` (drag and drop, or back to the drawer), with hours and
   * flags worked out as if saved; nothing is saved.
   */
  Rpc.make("planWhatIf", {
    payload: PlanWhatIfInput,
    success: PlanWhatIf,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The steps whose day `moves` would change, those moved and the later steps that follow them,
   * by job and step; nothing is saved. A step that keeps its day is left out.
   */
  Rpc.make("previewPlanMoves", {
    payload: PreviewPlanMovesInput,
    success: Schema.Array(PlanShift),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** The steps whose day `replanWorksOrder` would change; nothing is saved. */
  Rpc.make("previewReplan", {
    payload: ReplanWorksOrderInput,
    success: Schema.Array(PlanShift),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Save a what-if's moves, or any bulk move, all or none. */
  Rpc.make("applyPlanMoves", {
    payload: ApplyPlanMovesInput,
    success: PlanMoved,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Puts the steps of a bulk move back exactly as they were, all or none: day, place in the run
   * order, lock, machine and its standards. Refused if any has been moved, booked on or finished
   * since. Returns how many went back.
   */
  Rpc.make("undoPlanMoves", {
    payload: UndoPlanMovesInput,
    success: Schema.Int,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Hours planned against hours booked, by planning line and day; days with neither left out. */
  Rpc.make("planHours", {
    payload: PlanHoursInput,
    success: Schema.Array(PlanHoursDay),
    error: ValidationFailed,
  }),
  /**
   * Arrears (OrderlineBOX PCKt020c): in-house operations of open jobs still to do that are
   * planned before `before`, in plan order.
   */
  Rpc.make("planArrears", {
    payload: PlanArrearsInput,
    success: Schema.Array(ScheduledOperation),
  }),
  /** Move the arrears (or some of them) to one day. */
  Rpc.make("rescheduleArrears", {
    payload: RescheduleArrearsInput,
    success: ArrearsMoved,
    error: ValidationFailed,
  }),
  /** Take an operation off the plan, back to the board's drawer. */
  Rpc.make("unplanOperation", {
    payload: { operationId: RowId, was: Schema.optionalKey(PlannedAt) },
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Operations of open jobs with no planned date, earliest due first. */
  Rpc.make("unplannedOperations", {
    success: Schema.Array(UnplannedOperation),
  }),
  /** Suggested days for unplanned operations; nothing is saved. */
  Rpc.make("planSuggestions", {
    payload: PlanSuggestionsInput,
    success: Schema.Array(PlanSuggestion),
  }),
  /** Plan operations on their suggested days; returns the suggestions applied. */
  Rpc.make("acceptPlanSuggestions", {
    payload: AcceptPlanSuggestionsInput,
    success: Schema.Array(PlanSuggestion),
  }),
  Rpc.make("workingWeek", {
    payload: { machineCode: Schema.optionalKey(JobMachineCode) },
    success: WorkingWeek,
    error: NotFound,
  }),
  Rpc.make("setWorkingWeekDay", {
    payload: SetWorkingWeekDayInput,
    success: WorkingWeek,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Remove a machine's override, so the weekday follows the company week again. */
  Rpc.make("clearWorkingWeekDay", {
    payload: { machineCode: JobMachineCode, weekday: IsoWeekday },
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
  /** Each active operator's usual machine as of a day; operators with none are left out. */
  Rpc.make("usualMachines", {
    payload: { asOf: IsoDate },
    success: Schema.Array(UsualMachine),
  }),
  /** A day's daily tasks sheet, if one was kept, and the latest before it. */
  Rpc.make("dailyTasks", {
    payload: { day: IsoDate },
    success: DailyTasks,
  }),
  /** Keeps a day's daily tasks sheet, replacing what was kept. */
  Rpc.make("saveDailyTasks", {
    payload: SaveDailyTasksInput,
    success: Schema.Struct({ updatedAt: Schema.Date }),
    error: InvalidState,
  }),
  /** Forgets a day's sheet, so it starts again from the plan. */
  Rpc.make("clearDailyTasks", {
    payload: { day: IsoDate },
  }),
  /**
   * Outstanding jobs due on or before `through`, soonest due first, at most
   * `UPCOMING_JOBS_LIMIT`: the daily tasks sheet's jobs due soon. Without `from`, overdue ones
   * of any age too.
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
   * Book good, scrap and time against an operation. Refused until board is issued to a job
   * whose spec names one, and on a step done outside; booking the last operation complete
   * completes the job. Hand work is booked by crew (`crewSize`), without hours. A kit job's
   * steps are booked with `assembleKits` instead.
   */
  Rpc.make("bookProduction", {
    payload: BookProductionInput,
    success: ProductionBooking,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Batch production bookings (OrderlineBOX PCKt033): many bookings at once, any job and
   * machine, each booked on its own with every rule `bookProduction` applies. A line refused
   * says why and does not stop the others.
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
   * Put finished goods from a job into stock, on pallets allocated to the job. Allowed on a
   * complete job: booking its last operation completes it before the stock comes off. Refused
   * until board is issued to a job whose spec names one, on a kit job (`assembleKits`), and on a
   * sample's job, whose boxes never go into stock.
   */
  Rpc.make("bookToStock", {
    payload: BookToStockInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Book production on a job's step and its finished goods to stock in one transaction, with
   * every rule `bookProduction` and `bookToStock` apply: either both are booked or neither is.
   * The office's booking dialog uses it when the last step is booked complete. A retry with
   * the same idempotency keys returns what the first call booked.
   */
  Rpc.make("bookProductionToStock", {
    payload: BookProductionToStockInput,
    success: ProductionToStock,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Take a receipt's stock back off its pallets: refused once any of them has been despatched,
   * moved, split, allocated, adjusted or counted, and on a kit's receipt. Returns the reversal.
   */
  Rpc.make("reverseJobReceipt", {
    payload: ReverseJobReceiptInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Change what a receipt put into stock, moving its stock with it: refused on a reversal, an
   * amendment, a reversed receipt and a kit's receipt, and when its pallets no longer hold the
   * stock to take back. Returns the amendment.
   */
  Rpc.make("amendJobReceipt", {
    payload: AmendJobReceiptInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("issueMaterial", {
    payload: IssueMaterialInput,
    /** One issue per pallet the material came off; damaged, short and notes on the first. */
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
   * Complete the job and tick every operation. Stock an order's job holds beyond what its
   * line still has to despatch is cleared (`leftover`), and a line with nothing left to
   * despatch closes; on a job already complete (its last operation was booked) that is all
   * it does. Board still held for the job goes back to free stock. Completing a job whose
   * board was never issued, or with nothing booked, needs a `reason`.
   */
  Rpc.make("completeWorksOrder", {
    payload: CompleteWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Put a complete job back to work, to book overs or put a mistake right: in progress (open
   * if nothing was done on it), with the operations its completion ticked, and its last one,
   * unticked. Leftover stock already cleared and an order line already closed stay as they
   * are. Refused on a job that is not complete.
   */
  Rpc.make("reopenWorksOrder", {
    payload: ReopenWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Put a job on hold: no timer can be started on it until it is released. A timer already
   * running carries on until it is stopped, and the job keeps its place in the plan. Holding a
   * held job changes its reason.
   */
  Rpc.make("holdWorksOrder", {
    payload: HoldWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Take a job off hold. Does nothing to one that is not on hold. */
  Rpc.make("releaseWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Marks a job's CAD as ready, or takes the mark off. It is shown on the job and in planning
   * and stops nothing. Marking a job already marked keeps who marked it first.
   */
  Rpc.make("setJobCadReady", {
    payload: SetJobCadReadyInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Splits a job nothing was done on: `quantity` of it goes onto a new job for the same order
   * line (or for stock), with the job's steps as they are, planned on their suggested days. What
   * the new job makes is held for the order line like the first job's. Refused with
   * `InvalidState` once the job has started or has board or outside work arranged for it, and
   * for a kit's, a component's or a sample's job. Answers with the new job.
   */
  Rpc.make("splitWorksOrder", {
    payload: SplitWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Merges jobs nothing was done on into one for all their quantity: jobs of one order line, or
   * jobs for stock of one item. The others are cancelled. The line's first job is always the one
   * kept, so the answer may not be the job asked for.
   */
  Rpc.make("mergeWorksOrders", {
    payload: MergeWorksOrdersInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** The jobs that can be merged with a job now, itself left out; none when it can't be. */
  Rpc.make("mergeableJobs", {
    payload: WoNoPayload,
    success: Schema.Array(MergeableJob),
  }),
  /**
   * Cancels a job nothing was done on. Board held for it goes back to free stock. Board still
   * to come for it on a board PO is refused with `BoardOnOrder` unless `boardPo` says what to
   * do with it, as when cancelling its order line; `cancel` needs `purchasing.edit`
   * (`Forbidden`).
   */
  Rpc.make("cancelWorksOrder", {
    payload: { woNo: PositiveInt, boardPo: Schema.optionalKey(CancelLineBoardPo) },
    success: WorksOrder,
    error: Schema.Union([Forbidden, NotFound, InvalidState, BoardOnOrder]),
  }),
).middleware(Authentication) {}
