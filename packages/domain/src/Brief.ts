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
 * What needs attention on a day, by the screens' own rules, so everyone who asks (on screen or
 * through Claude) gets one answer. No money, and no contact details but whom to tell of a moved
 * date (`BriefMovedLine`).
 */

/** `count` counts them all. */
export const BRIEF_ROWS = 50;
/** From `asOf`, checked against the machines' hours. */
export const BRIEF_PLAN_DAYS = 14;
/** After `asOf`. */
export const BRIEF_DELIVERY_DAYS = 7;
/** Before `asOf`. */
export const BRIEF_COMPLETED_DAYS = 7;
/** In characters, ending in "…". */
export const BRIEF_NOTE_LENGTH = 300;

export const OperationsBriefInput = Schema.Struct({
  /** The caller's business date. */
  asOf: IsoDate,
  /** In each list; `BRIEF_ROWS` by default. */
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(BRIEF_ROWS))),
});
export type OperationsBriefInput = typeof OperationsBriefInput.Type;

/** Its most urgent rows, and how many there are in all. */
const BriefList = <Row extends Schema.Top>(row: Row) =>
  Schema.Struct({ count: Schema.Int, rows: Schema.Array(row) });

export const BriefTask = Schema.Struct({
  id: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** A spec task's item, at its latest version. */
  specNo: Schema.NullOr(ItemNo),
  specDescription: Schema.NullOr(Schema.String),
  /** That a follow-up chases. */
  quoteNo: Schema.NullOr(Schema.Int),
  quoteReference: Schema.NullOr(Schema.String),
  taskTypeCode: Schema.String,
  taskType: Schema.String,
  dueOn: IsoDate,
  /** As is `completionNote`, cut after `BRIEF_NOTE_LENGTH` characters. */
  notes: Schema.String,
  completedAt: Schema.NullOr(Schema.Date),
  completionNote: Schema.String,
});

export const BriefTasks = Schema.Struct({
  /** Oldest first. */
  overdue: BriefList(BriefTask),
  dueToday: BriefList(BriefTask),
  /** Newest first. */
  recentlyCompleted: BriefList(BriefTask),
});

const LineFields = {
  customerCode: Schema.String,
  customerName: Schema.String,
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
};

const JobFields = {
  woNo: Schema.Int,
  status: WorksOrderStatus,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The order line's, or the order's. */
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
   * The order line a new date for the job would move (`rescheduleDeliveries`); null for a job with
   * none, or whose line has call-offs, each with a date of its own.
   */
  movableLineId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** When a delivery of its order line is due later than we first promised. */
  dateMove: Schema.optionalKey(Schema.NullOr(OrderDateMove)),
};

export const BriefOverdueJob = Schema.Struct({
  ...JobFields,
  daysLate: Schema.Int,
  /** Booked on its last step. */
  madeQty: Schema.Number,
  /** Of its first step not done ("outwork": a supplier's). */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Earliest, of a step still to do. */
  plannedOn: Schema.NullOr(IsoDate),
});
export type BriefOverdueJob = typeof BriefOverdueJob.Type;

export const BriefFinishingLate = Schema.Struct({
  ...JobFields,
  /** Its last planned step here. */
  plannedFinishOn: IsoDate,
  lastMachineCode: Schema.String,
  daysAfterDue: Schema.Int,
  /** Due before `asOf` already, so in `overdueJobs` too. */
  overdue: Schema.Boolean,
});
export type BriefFinishingLate = typeof BriefFinishingLate.Type;

/**
 * An open order line nobody is making, past its due date or bought in for after it: bought goods,
 * stock, or made and not shipped yet. Its next delivery decides, a call-off's or its own.
 */
export const BriefLateLine = Schema.Struct({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  salesOrderLineId: RowId,
  ...LineFields,
  /** Of the whole line. */
  outstanding: Schema.Number,
  dueOn: IsoDate,
  rush: Schema.Boolean,
  /** The line a new date would move; null with call-offs. */
  movableLineId: Schema.NullOr(RowId),
  /** When not yet overdue, the days after due its goods are expected. */
  daysLate: Schema.Int,
  /** The PO still to bring its goods, and the last day one is expected. */
  poNo: Schema.NullOr(Schema.Int),
  expectedOn: Schema.NullOr(IsoDate),
  /** Made and not shipped yet; null for goods we don't make. */
  madeWoNo: Schema.NullOr(Schema.Int),
});
export type BriefLateLine = typeof BriefLateLine.Type;

/** Or a call-off of one still to ship, due later than we first promised. */
export const BriefMovedLine = Schema.Struct({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  salesOrderLineId: RowId,
  /** Null for the line's own date. */
  callOffSeq: Schema.NullOr(Schema.Int),
  /** Null for goods bought in or shipped from stock. */
  woNo: Schema.NullOr(Schema.Int),
  ...LineFields,
  dateMove: OrderDateMove,
  /** From the day first promised to the day it is due now. */
  daysPastPromise: Schema.Int,
  /** "" when the order names nobody; the phone and email are "" too without `contacts.view`. */
  contactName: Schema.String,
  contactPhone: Schema.String,
  contactEmail: Schema.String,
  /** "" when nobody has said (`setLateOrderStep`). */
  nextStep: Schema.String,
  owner: Schema.NullOr(Schema.String),
  /** Null when nobody of that email has signed in. */
  ownerName: Schema.NullOr(Schema.String),
});
export type BriefMovedLine = typeof BriefMovedLine.Type;

/**
 * As the planning board's row shows it: the machine and those planned on it
 * (`planningResourceCode`), work not done.
 */
export const BriefOverloadedDay = Schema.Struct({
  /** `closed`: the machine has no hours that day. */
  problem: Schema.Literals(["over_capacity", "closed"]),
  machineCode: Schema.String,
  machineName: Schema.String,
  day: IsoDate,
  operationCount: Schema.Int,
  plannedHours: Schema.Number,
  /** 0 when closed. */
  capacityHours: Schema.Number,
  overHours: Schema.Number,
  catchUp: Schema.Boolean,
});
export type BriefOverloadedDay = typeof BriefOverloadedDay.Type;

export const BriefPlanFlags = Schema.Struct({
  /** Jobs not overdue yet first, then the most days after due. */
  finishingLate: BriefList(BriefFinishingLate),
  /** The `BRIEF_PLAN_DAYS` days from `asOf`, soonest first. */
  overloadedDays: BriefList(BriefOverloadedDay),
});

/**
 * Runs by the next working day without its board: not issued, nor enough held for it or free of its
 * stock sheet (`JobBoard.inStock`).
 */
export const BriefBoardShortage = Schema.Struct({
  ...JobFields,
  /** Here. */
  nextMachineCode: Schema.String,
  plannedOn: IsoDate,
  board: JobBoard,
});

/** Planned to run before what it needs is in (`arrivesAfterRun`). */
export const BriefLateArrival = Schema.Struct({
  ...JobFields,
  /** `outwork`: the outside step before the one named. */
  waitsFor: Schema.Literals(["board", "outwork"]),
  /** The last to come in when there are several. */
  poNo: Schema.NullOr(Schema.Int),
  /** The last of it. */
  expectedOn: IsoDate,
  /** The first step planned before that. */
  machineCode: Schema.String,
  plannedOn: IsoDate,
  /** Between the two. */
  daysLate: Schema.Int,
});
export type BriefLateArrival = typeof BriefLateArrival.Type;

/** Not printed, and planned or due by the next working day. */
export const BriefJobSheet = Schema.Struct({
  ...JobFields,
  /** Earliest, of a step still to do. */
  plannedOn: Schema.NullOr(IsoDate),
  nextMachineCode: Schema.NullOr(Schema.String),
  overdue: Schema.Boolean,
});

/**
 * `short_of_stock`: the job's stock and the free stock don't cover what the order line still has to
 * ship. `no_trip`: it goes on our truck and is planned on no trip.
 */
export const BriefDeliveryProblem = Schema.Literals(["short_of_stock", "no_trip"]);

/** A delivery still owed: an order line, or one instalment of a call-off. */
export const BriefDeliveryAtRisk = Schema.Struct({
  problems: Schema.Array(BriefDeliveryProblem),
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  /** Null for a line without a schedule. */
  callOffSeq: Schema.NullOr(Schema.Int),
  dueOn: IsoDate,
  ...LineFields,
  /** Of this delivery. */
  quantity: Schema.Number,
  /** Of the whole line, which the stock is measured against. */
  lineOutstandingQty: Schema.Number,
  /** On pallets of the line's job. */
  allocatedStock: Schema.Number,
  freeStock: Schema.Number,
  deliveryMethod: DeliveryMethod,
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(IsoDate),
  woNo: Schema.NullOr(Schema.Int),
  jobStatus: Schema.NullOr(WorksOrderStatus),
});
export type BriefDeliveryAtRisk = typeof BriefDeliveryAtRisk.Type;

/** No prices. */
export const BriefOverduePurchaseOrder = Schema.Struct({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** `other`: not board, roll or a finished item. */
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
  acknowledged: Schema.Boolean,
  /** Null for stock. */
  woNo: Schema.NullOr(Schema.Int),
  orderNo: Schema.NullOr(Schema.Int),
});

/**
 * Each section is null for staff who may not see it (`BRIEF_PERMISSIONS`), never for "nothing to
 * report".
 */
export const OperationsBrief = Schema.Struct({
  asOf: IsoDate,
  /** Catch-up days are skipped. */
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

/** For the At risk panel: the brief's own lists. */
export const JobsAtRisk = Schema.Struct({
  /** Due on `asOf` or later, but planned to finish after. Most days after due first. */
  willBeLate: BriefList(BriefFinishingLate),
  /** Most days late first. */
  overdue: BriefList(BriefOverdueJob),
  /** Soonest run first. */
  arrivesLate: Schema.optionalKey(BriefList(BriefLateArrival)),
  /** Open order lines with no job being made. */
  willBeLateLines: Schema.optionalKey(BriefList(BriefLateLine)),
  overdueLines: Schema.optionalKey(BriefList(BriefLateLine)),
  /**
   * Open order lines and call-offs due later than we first promised. Those whose customer isn't
   * told yet first, then soonest due.
   */
  moved: Schema.optionalKey(
    Schema.Struct({
      ...BriefList(BriefMovedLine).fields,
      /** Of them, the customer hasn't been told. */
      untold: Schema.Int,
    }),
  ),
});
export type JobsAtRisk = typeof JobsAtRisk.Type;

/** The `view` permission of the screens it is read from. */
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
  /** For the signed-in member of staff. */
  Rpc.make("operationsBrief", {
    payload: OperationsBriefInput,
    success: OperationsBrief,
  }),
  /** Late, or will be as planned. */
  Rpc.make("jobsAtRisk", {
    payload: OperationsBriefInput,
    success: JobsAtRisk,
  }),
).middleware(Authentication) {}
