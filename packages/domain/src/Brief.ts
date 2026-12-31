import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { IsoDate, PositiveInt, RowId } from "./Common.ts";
import { DeliveryMethod } from "./Delivery.ts";
import { ItemNo } from "./ItemNumber.ts";
import { JobBoard } from "./JobBoard.ts";
import { OrderDateMove } from "./OrderDates.ts";
import type { Permission } from "./Permissions.ts";
import { WorksOrderStatus } from "./Production.ts";
import { PurchaseOrderCategory } from "./Purchasing.ts";

/**
 * The operations brief: what needs attention on a day, worked out on the server with the
 * screens' own rules, so everyone who asks (on screen or through Claude) gets one answer. It
 * carries no money, and no contact details but whom to tell of a moved date (`BriefMovedLine`).
 */

/** The most rows a list in the brief holds; its `count` counts them all. */
export const BRIEF_ROWS = 50;
/** How many days of the plan, from `asOf`, are checked against the machines' hours. */
export const BRIEF_PLAN_DAYS = 14;
/** Deliveries due up to this many days after `asOf` are checked. */
export const BRIEF_DELIVERY_DAYS = 7;
/** Tasks completed up to this many days before `asOf` are listed. */
export const BRIEF_COMPLETED_DAYS = 7;
/** A task's notes are cut after this many characters, ending in "…". */
export const BRIEF_NOTE_LENGTH = 300;

export const OperationsBriefInput = Schema.Struct({
  /** "Today" (the caller's business date). */
  asOf: IsoDate,
  /** Rows in each list, at most and by default `BRIEF_ROWS`. */
  limit: Schema.optionalKey(PositiveInt.pipe(Schema.check(Schema.isLessThanOrEqualTo(BRIEF_ROWS)))),
});
export type OperationsBriefInput = typeof OperationsBriefInput.Type;

/** A list in the brief: its most urgent rows, and how many there are in all. */
const BriefList = <Row extends Schema.Top>(row: Row) =>
  Schema.Struct({ count: Schema.Int, rows: Schema.Array(row) });

// ---------------------------------------------------------------------------
// CRM tasks

export const BriefTask = Schema.Struct({
  id: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** A spec task's item and what it is (its latest version). */
  specNo: Schema.NullOr(ItemNo),
  specDescription: Schema.NullOr(Schema.String),
  /** The quote a follow-up chases. */
  quoteNo: Schema.NullOr(Schema.Int),
  quoteReference: Schema.NullOr(Schema.String),
  taskTypeCode: Schema.String,
  taskType: Schema.String,
  dueOn: IsoDate,
  /** Cut after `BRIEF_NOTE_LENGTH` characters, as is `completionNote`. */
  notes: Schema.String,
  completedAt: Schema.NullOr(Schema.Date),
  completionNote: Schema.String,
});
export type BriefTask = typeof BriefTask.Type;

/** CRM tasks assigned to the signed-in user. */
export const BriefTasks = Schema.Struct({
  /** Open, due before `asOf`, oldest first. */
  overdue: BriefList(BriefTask),
  /** Open, due on `asOf`. */
  dueToday: BriefList(BriefTask),
  /** Completed on one of the `BRIEF_COMPLETED_DAYS` days before `asOf` or on it, newest first. */
  recentlyCompleted: BriefList(BriefTask),
});
export type BriefTasks = typeof BriefTasks.Type;

// ---------------------------------------------------------------------------
// Jobs

/** What says which job a row is about. */
const JobFields = {
  woNo: Schema.Int,
  status: WorksOrderStatus,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The order line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  /** Null for a job for stock. */
  orderNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  quantity: Schema.Number,
  dueOn: IsoDate,
  rush: Schema.optionalKey(Schema.Boolean),
  /**
   * The order line a new date for the job would move (`rescheduleDeliveries`); null for a job
   * with none, or whose line has call-offs, each with a date of its own.
   */
  movableLineId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** Set when a delivery of its order line is due later than we first promised. */
  dateMove: Schema.optionalKey(Schema.NullOr(OrderDateMove)),
};

/** An open or in-progress job due before `asOf`. */
export const BriefOverdueJob = Schema.Struct({
  ...JobFields,
  daysLate: Schema.Int,
  /** Good quantity booked on its last step. */
  madeQty: Schema.Number,
  /** Machine of its first step not done ("outwork": a supplier's); null with none left. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Earliest planned day of a step still to do; null when none is planned. */
  plannedOn: Schema.NullOr(IsoDate),
});
export type BriefOverdueJob = typeof BriefOverdueJob.Type;

/** An open or in-progress job with a step here still to do planned after the job's due date. */
export const BriefFinishingLate = Schema.Struct({
  ...JobFields,
  /** The day its last planned step here is planned, and that step's machine. */
  plannedFinishOn: IsoDate,
  lastMachineCode: Schema.String,
  daysAfterDue: Schema.Int,
  /** Due before `asOf` already, so in `overdueJobs` too. */
  overdue: Schema.Boolean,
});
export type BriefFinishingLate = typeof BriefFinishingLate.Type;

/**
 * An open order line nobody is making, past its due date or bought in for after it: bought
 * goods, stock, or made and not shipped yet. Its next delivery decides, a call-off's or its own.
 */
export const BriefLateLine = Schema.Struct({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  salesOrderLineId: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  /** Still to ship of the whole line. */
  outstanding: Schema.Number,
  /** Its next delivery's date. */
  dueOn: IsoDate,
  rush: Schema.Boolean,
  /** As on a job: the line a new date would move; null with call-offs. */
  movableLineId: Schema.NullOr(RowId),
  /** Days past due on `asOf` when overdue; else the days after due its goods are expected. */
  daysLate: Schema.Int,
  /** The PO still to bring its goods, and the last day one is expected; null with none. */
  poNo: Schema.NullOr(Schema.Int),
  expectedOn: Schema.NullOr(IsoDate),
  /** Its job, made and not shipped yet; null for goods we don't make. */
  madeWoNo: Schema.NullOr(Schema.Int),
});
export type BriefLateLine = typeof BriefLateLine.Type;

/** An open order line, or a call-off of one still to ship, due later than we first promised. */
export const BriefMovedLine = Schema.Struct({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  salesOrderLineId: RowId,
  /** The call-off that moved; null for the line's own date. */
  callOffSeq: Schema.NullOr(Schema.Int),
  /** The job making it; null for goods bought in or shipped from stock. */
  woNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.String,
  customerName: Schema.String,
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  dateMove: OrderDateMove,
  /** Days from the day first promised to the day it is due now. */
  daysPastPromise: Schema.Int,
  /**
   * Who ordered it, to tell them: "" when the order names nobody. The phone and email are "" too
   * for staff without `contacts.view`.
   */
  contactName: Schema.String,
  contactPhone: Schema.String,
  contactEmail: Schema.String,
  /** What happens next, "" when nobody has said, and whose job it is (`setLateOrderStep`). */
  nextStep: Schema.String,
  owner: Schema.NullOr(Schema.String),
  /** The owner's name; null when nobody of that email has signed in. */
  ownerName: Schema.NullOr(Schema.String),
});
export type BriefMovedLine = typeof BriefMovedLine.Type;

/**
 * A machine on a day with more work planned than it has hours, as the planning board's row
 * shows it: the machine and those planned on it (`planningResourceCode`), work not done.
 */
export const BriefOverloadedDay = Schema.Struct({
  /** `closed`: work is planned on a day the machine has no hours. */
  problem: Schema.Literals(["over_capacity", "closed"]),
  machineCode: Schema.String,
  machineName: Schema.String,
  day: IsoDate,
  /** Steps planned that day. */
  operationCount: Schema.Int,
  plannedHours: Schema.Number,
  /** 0 when closed. */
  capacityHours: Schema.Number,
  overHours: Schema.Number,
  /** A catch-up or overtime day. */
  catchUp: Schema.Boolean,
});
export type BriefOverloadedDay = typeof BriefOverloadedDay.Type;

export const BriefPlanFlags = Schema.Struct({
  /** Jobs not overdue yet first, then the most days after due. */
  finishingLate: BriefList(BriefFinishingLate),
  /** The `BRIEF_PLAN_DAYS` days from `asOf`, soonest first. */
  overloadedDays: BriefList(BriefOverloadedDay),
});
export type BriefPlanFlags = typeof BriefPlanFlags.Type;

/**
 * A job that runs by the next working day without its board: not issued, nor enough held for it
 * or free of its stock sheet (`JobBoard.inStock`, the Production Plan's "short").
 */
export const BriefBoardShortage = Schema.Struct({
  ...JobFields,
  /** Its next step here, and the day it is planned. */
  nextMachineCode: Schema.String,
  plannedOn: IsoDate,
  /** Where the board is: its state, supplier, PO, when it is due, and the sheets needed and held. */
  board: JobBoard,
});
export type BriefBoardShortage = typeof BriefBoardShortage.Type;

/**
 * A job planned to run before what it needs is in: its board, or work a supplier has. The rule is
 * `arrivesAfterRun`.
 */
export const BriefLateArrival = Schema.Struct({
  ...JobFields,
  /** `board`: its board; `outwork`: the outside step before the one named. */
  waitsFor: Schema.Literals(["board", "outwork"]),
  /** The PO it is on; the last to come in when there are several. */
  poNo: Schema.NullOr(Schema.Int),
  /** When the last of it is expected. */
  expectedOn: IsoDate,
  /** The first step planned before that, and its day. */
  machineCode: Schema.String,
  plannedOn: IsoDate,
  /** Days between the two. */
  daysLate: Schema.Int,
});
export type BriefLateArrival = typeof BriefLateArrival.Type;

/** An open or in-progress job whose sheet is not printed, planned or due by the next working day. */
export const BriefJobSheet = Schema.Struct({
  ...JobFields,
  /** Earliest planned day of a step still to do; null when none is planned. */
  plannedOn: Schema.NullOr(IsoDate),
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Due before `asOf`. */
  overdue: Schema.Boolean,
});
export type BriefJobSheet = typeof BriefJobSheet.Type;

// ---------------------------------------------------------------------------
// Deliveries

/**
 * - `short_of_stock`: the job's stock and the free stock don't cover what the order line still
 *   has to ship (the delivery schedule's "insufficient");
 * - `no_trip`: it goes on our truck and is planned on no trip.
 */
export const BriefDeliveryProblem = Schema.Literals(["short_of_stock", "no_trip"]);
export type BriefDeliveryProblem = typeof BriefDeliveryProblem.Type;

/** A delivery still owed (an order line, or one instalment of a call-off) that may not go out. */
export const BriefDeliveryAtRisk = Schema.Struct({
  problems: Schema.Array(BriefDeliveryProblem),
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  /** The call-off instalment; null for a line without a schedule. */
  callOffSeq: Schema.NullOr(Schema.Int),
  dueOn: IsoDate,
  customerCode: Schema.String,
  customerName: Schema.String,
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  /** Due on this delivery. */
  quantity: Schema.Number,
  /** Everything the line still has to ship, which the stock is measured against. */
  lineOutstandingQty: Schema.Number,
  /** On pallets of the line's job, and free. */
  allocatedStock: Schema.Number,
  freeStock: Schema.Number,
  deliveryMethod: DeliveryMethod,
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(IsoDate),
  woNo: Schema.NullOr(Schema.Int),
  jobStatus: Schema.NullOr(WorksOrderStatus),
});
export type BriefDeliveryAtRisk = typeof BriefDeliveryAtRisk.Type;

// ---------------------------------------------------------------------------
// Purchase orders

/** An open PO line due before `asOf`. No prices. */
export const BriefOverduePurchaseOrder = Schema.Struct({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** What it buys; `other` for anything that is not board, roll or a finished item. */
  kind: Schema.Literals(["board", "roll", "finished", "other"]),
  category: PurchaseOrderCategory,
  /** Null for a line described in words only. */
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  unitCode: Schema.String,
  quantity: Schema.Number,
  outstandingQty: Schema.Number,
  dueOn: IsoDate,
  daysLate: Schema.Int,
  /** The supplier has acknowledged the line. */
  acknowledged: Schema.Boolean,
  /** The job and sales order it is for; null with none (for stock). */
  woNo: Schema.NullOr(Schema.Int),
  orderNo: Schema.NullOr(Schema.Int),
});
export type BriefOverduePurchaseOrder = typeof BriefOverduePurchaseOrder.Type;

// ---------------------------------------------------------------------------
// The brief

/**
 * The brief's sections, each null for staff who may not see it (`BRIEF_PERMISSIONS`): null is
 * "no access", never "nothing to report".
 */
export const OperationsBrief = Schema.Struct({
  asOf: IsoDate,
  /** The plant's next normal working day after `asOf` (catch-up days are skipped). */
  nextWorkingDay: IsoDate,
  tasks: Schema.NullOr(BriefTasks),
  /** Most days late first. */
  overdueJobs: Schema.NullOr(BriefList(BriefOverdueJob)),
  planFlags: Schema.NullOr(BriefPlanFlags),
  /** Planned from `asOf` to `nextWorkingDay`, soonest first. */
  boardShortages: Schema.NullOr(BriefList(BriefBoardShortage)),
  /** Due from `asOf` to `BRIEF_DELIVERY_DAYS` days on, soonest first. */
  deliveriesAtRisk: Schema.NullOr(BriefList(BriefDeliveryAtRisk)),
  /** Most days late first. */
  overduePurchaseOrders: Schema.NullOr(BriefList(BriefOverduePurchaseOrder)),
  /** By the day each is needed: planned or due, whichever is sooner. */
  outstandingJobSheets: Schema.NullOr(BriefList(BriefJobSheet)),
});
export type OperationsBrief = typeof OperationsBrief.Type;

/** Late jobs on their own, for the At risk panel: the brief's own lists. */
export const JobsAtRisk = Schema.Struct({
  /** Due on `asOf` or later, but planned to finish after it is due. Most days after due first. */
  willBeLate: BriefList(BriefFinishingLate),
  /** Due before `asOf`. Most days late first. */
  overdue: BriefList(BriefOverdueJob),
  /**
   * Jobs planned to run before their board, or work a supplier has, is due in. Soonest run
   * first.
   */
  arrivesLate: Schema.optionalKey(BriefList(BriefLateArrival)),
  /** The same two lists of open order lines with no job being made: `BriefLateLine`. */
  willBeLateLines: Schema.optionalKey(BriefList(BriefLateLine)),
  overdueLines: Schema.optionalKey(BriefList(BriefLateLine)),
  /**
   * Open order lines and call-offs due later than we first promised, made here or not, on
   * whatever date they are due now. Those whose customer isn't told yet first, then soonest due.
   */
  moved: Schema.optionalKey(
    Schema.Struct({
      ...BriefList(BriefMovedLine).fields,
      /** How many of them the customer hasn't been told of. */
      untold: Schema.Int,
    }),
  ),
});
export type JobsAtRisk = typeof JobsAtRisk.Type;

/** Who sees each section: the `view` permission of the screens it is read from. */
export const BRIEF_PERMISSIONS = {
  tasks: "sales.view",
  overdueJobs: "production.view",
  planFlags: "production.view",
  boardShortages: "production.view",
  deliveriesAtRisk: "despatch.view",
  overduePurchaseOrders: "purchasing.view",
  outstandingJobSheets: "production.view",
} as const satisfies {
  readonly [K in Exclude<keyof OperationsBrief, "asOf" | "nextWorkingDay">]: Permission;
};

export class BriefRpcs extends RpcGroup.make(
  /** What needs attention on a day, for the signed-in member of staff. */
  Rpc.make("operationsBrief", {
    payload: OperationsBriefInput,
    success: OperationsBrief,
  }),
  /** The jobs that are late, or will be as planned, by the brief's rules. */
  Rpc.make("jobsAtRisk", {
    payload: OperationsBriefInput,
    success: JobsAtRisk,
  }),
).middleware(Authentication) {}
