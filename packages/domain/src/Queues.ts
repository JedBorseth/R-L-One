import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { JobBoardState } from "./JobBoard.ts";
import { purchaseOrderKinds, type toOrderTabs } from "./literals.ts";
import type { Permission } from "./Permissions.ts";
import { arrivesAfterRun } from "./PlanArrival.ts";
import { WorksOrderStatus } from "./Production.ts";
import { PurchaseOrder, PurchaseOrderType } from "./Purchasing.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * How many things wait at each hand-off. Null for staff without the queue's permission
 * (`QUEUE_PERMISSIONS`), so the dashboard shows each person only their own queues.
 */
export const WorkQueues = Schema.Struct({
  quotesToApprove: Schema.NullOr(Schema.Int),
  quotesToConvert: Schema.NullOr(Schema.Int),
  /** Current items whose latest version is pending or unapproved. */
  specsToApprove: Schema.NullOr(Schema.Int),
  /** Open and never acknowledged, or changed since. */
  ordersToAcknowledge: Schema.NullOr(Schema.Int),
  /** The rows of Board to order: board to order, or short of it. */
  jobsNeedingBoard: Schema.NullOr(Schema.Int),
  boardDecisionsAwaiting: Schema.NullOr(Schema.Int),
  /** Waiting for the PO or the job sheet. */
  boardDecisionsToProcess: Schema.NullOr(Schema.Int),
  /** Sent back to the office with a question. */
  boardDecisionsReturned: Schema.NullOr(Schema.Int),
  /** With something still to order. */
  boughtInToOrder: Schema.NullOr(Schema.Int),
  /** Sizes below their minimum or at their re-order level, counting what is on order for stock. */
  stockBoardToReorder: Schema.NullOr(Schema.Int),
  /**
   * Grades and widths below their minimum on hand, or with more open job demand than on hand and on
   * order.
   */
  rollStockToOrder: Schema.NullOr(Schema.Int),
  inkToOrder: Schema.NullOr(Schema.Int),
  /** Or at their re-order level. */
  inkBelowMinimum: Schema.NullOr(Schema.Int),
  stockBoardOrdersToPrint: Schema.NullOr(Schema.Int),
  jobBoardOrdersToPrint: Schema.NullOr(Schema.Int),
  /** Expected before `asOf`, by the ETA the supplier gave, else the due date. */
  latePurchaseOrderLines: Schema.NullOr(Schema.Int),
  /** Pallets held for outstanding jobs with none issued yet. */
  boardToIssue: Schema.NullOr(Schema.Int),
  /**
   * With goods made and not all booked to stock, or finished with nothing counted:
   * `pageWorksOrders` with `toBookToStock`.
   */
  jobsToBookToStock: Schema.NullOr(Schema.Int),
  /** With stock to ship, each call-off its own: the rows of `pageDespatchableLines`. */
  linesReadyToShip: Schema.NullOr(Schema.Int),
  /** Confirmed ones only. */
  despatchesMissingProof: Schema.NullOr(Schema.Int),
  /**
   * Short, damaged or refused, and carrier or pickup loads not delivered, with no return, credit or
   * "nothing more needed" yet.
   */
  deliveriesWithProblem: Schema.NullOr(Schema.Int),
  /** Nobody has credited them, nor said they need no credit. */
  returnsToCredit: Schema.NullOr(Schema.Int),
  /** BOLs drivers collected empty pallets on, waiting for a credit or a reason. */
  palletsToCredit: Schema.NullOr(Schema.Int),
  /** To be paid for before they ship, with no payment recorded. */
  ordersToPrepay: Schema.NullOr(Schema.Int),
  /** Packed and waiting for the customer. */
  pickupsWaiting: Schema.NullOr(Schema.Int),
  customerRequests: Schema.NullOr(Schema.Int),
  quoteRequestsToPrice: Schema.NullOr(Schema.Int),
  /** Due before `asOf`. */
  quoteRequestsLate: Schema.NullOr(Schema.Int),
  /** Assigned to the signed-in user, due on or before `asOf`. */
  myCrmTasksDue: Schema.NullOr(Schema.Int),
  /** Sent and not yet won or lost. */
  quotesAwaitingReply: Schema.NullOr(Schema.Int),
  samplesToMake: Schema.NullOr(Schema.Int),
  samplesToSend: Schema.NullOr(Schema.Int),
  samplesAwaitingReply: Schema.NullOr(Schema.Int),
  /** In-house steps of open jobs planned before `asOf` and not done. */
  planArrears: Schema.NullOr(Schema.Int),
  /** With no operations, so on no machine's plan. */
  jobsWithoutRoute: Schema.NullOr(Schema.Int),
  /** The day's rows of `listExpectedDeliveries`. */
  goodsDueToday: Schema.NullOr(Schema.Int),
  /** Raised at goods in and not cleared. */
  supplierFollowUps: Schema.NullOr(Schema.Int),
  /** Delivery and collection trips not done. */
  tripsToday: Schema.NullOr(Schema.Int),
  invoicesToIssue: Schema.NullOr(Schema.Int),
  /** Issued and not yet posted to QuickBooks. */
  invoicesToPost: Schema.NullOr(Schema.Int),
  /**
   * Goods billed ahead and deposits paid that will not ship: the order line closed short, or the
   * order is done.
   */
  billedNotShipped: Schema.NullOr(Schema.Int),
  /** Entered and not yet posted. */
  supplierInvoicesToPost: Schema.NullOr(Schema.Int),
  /** New dies and plates won quotes need, with no tooling PO yet. */
  toolingToOrder: Schema.NullOr(Schema.Int),
  toolingPosNotSent: Schema.NullOr(Schema.Int),
  /**
   * Flagged as needing repair, needed by an open order line or job, and not yet on a tooling PO
   * (Trello card 105).
   */
  toolingToRepair: Schema.NullOr(Schema.Int),
  /** Leaves out orders brought over from the old system. */
  sundryPosNotSent: Schema.NullOr(Schema.Int),
  /**
   * Open floor problems (docs/floor-problems.md), for staff with `production.edit`,
   * `production.book` or `purchasing.edit`.
   */
  floorProblemsOpen: Schema.NullOr(Schema.Int),
});
export type WorkQueues = typeof WorkQueues.Type;

/** Who sees each queue: the permission of the action that clears it. */
export const QUEUE_PERMISSIONS = {
  quotesToApprove: "quotes.approve",
  quotesToConvert: "estimating.edit",
  specsToApprove: "quotes.approve",
  ordersToAcknowledge: "orders.edit",
  jobsNeedingBoard: "purchasing.edit",
  boardDecisionsAwaiting: "purchasing.decide",
  boardDecisionsToProcess: "purchasing.edit",
  boardDecisionsReturned: "orders.edit",
  boughtInToOrder: "purchasing.edit",
  stockBoardToReorder: "purchasing.edit",
  rollStockToOrder: "purchasing.edit",
  inkToOrder: "purchasing.edit",
  inkBelowMinimum: "purchasing.edit",
  stockBoardOrdersToPrint: "purchasing.edit",
  jobBoardOrdersToPrint: "purchasing.edit",
  latePurchaseOrderLines: "purchasing.edit",
  boardToIssue: ["production.book", "stock.edit"],
  jobsToBookToStock: "production.book",
  linesReadyToShip: "despatch.edit",
  despatchesMissingProof: "despatch.edit",
  // Despatch take the goods back, the order desk talk to the customer, accounts credit them.
  deliveriesWithProblem: ["despatch.edit", "orders.edit", "invoices.issue"],
  returnsToCredit: "invoices.credit",
  palletsToCredit: "invoices.credit",
  ordersToPrepay: "credit.override",
  pickupsWaiting: ["despatch.edit", "orders.edit"],
  customerRequests: "estimating.edit",
  quoteRequestsToPrice: "estimating.edit",
  quoteRequestsLate: "estimating.edit",
  myCrmTasksDue: "sales.edit",
  quotesAwaitingReply: "estimating.edit",
  samplesToMake: "estimating.edit",
  samplesToSend: "estimating.edit",
  samplesAwaitingReply: "estimating.edit",
  planArrears: "production.edit",
  jobsWithoutRoute: "production.edit",
  goodsDueToday: "goods.receive",
  supplierFollowUps: "purchasing.edit",
  tripsToday: "despatch.edit",
  invoicesToIssue: "invoices.issue",
  invoicesToPost: "invoices.issue",
  billedNotShipped: "invoices.credit",
  supplierInvoicesToPost: "invoices.issue",
  toolingToOrder: "purchasing.edit",
  toolingPosNotSent: "purchasing.edit",
  toolingToRepair: "purchasing.edit",
  sundryPosNotSent: "purchasing.edit",
  // Planning, the floor's supervisors and Purchasing act on problems; read-only staff don't.
  floorProblemsOpen: ["production.edit", "production.book", "purchasing.edit"],
} as const satisfies {
  readonly [K in keyof WorkQueues]: Permission | ReadonlyArray<Permission>;
};

/** Any one of the queue's permissions will do. */
export const canSeeQueue = (
  key: keyof WorkQueues,
  can: (permission: Permission) => boolean,
): boolean => {
  const needs: Permission | ReadonlyArray<Permission> = QUEUE_PERMISSIONS[key];
  return typeof needs === "string" ? can(needs) : needs.some(can);
};

/**
 * A die or plate set a job waits for (Trello card 69): proposed and not ordered yet, on a tooling
 * PO line not yet received (late once past due), or flagged as needing repair (Trello card 105).
 */
export const JobToolingStatus = Schema.Struct({
  kind: Schema.Literals(["die", "plate"]),
  state: Schema.Literals(["to_order", "on_order", "late", "repair"]),
  poNo: Schema.NullOr(Schema.Int),
  dueOn: Schema.NullOr(IsoDate),
  /** `repair` only: the tool's number and what is wrong with it. */
  number: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
});
export type JobToolingStatus = typeof JobToolingStatus.Type;

/**
 * An ink a job prints with that is not in yet (docs/ink.md): not enough on hand or on order for its
 * open jobs (`to_order`), or covered only by what is on order (`late` once past due).
 */
export const JobInkStatus = Schema.Struct({
  colour: Schema.String,
  state: Schema.Literals(["to_order", "on_order", "late"]),
  poNo: Schema.NullOr(Schema.Int),
  dueOn: Schema.NullOr(IsoDate),
});
export type JobInkStatus = typeof JobInkStatus.Type;

export const JobBoardStatus = Schema.Struct({
  woNo: Schema.Int,
  state: JobBoardState,
  dueOn: Schema.NullOr(IsoDate),
  /** The day the last of the board on order is expected. */
  lastDueOn: Schema.NullOr(IsoDate),
  /** The day of the first planned step of our own not done yet. */
  runsOn: Schema.NullOr(IsoDate),
  /**
   * Sheets, a laminated job's inner sleeves aside; null when it needs none, or how many isn't
   * known.
   */
  neededQty: Schema.NullOr(Schema.Number),
  onOrderQty: Schema.Number,
  /** Sheets on pallets held for the job. */
  heldQty: Schema.Number,
  issuedQty: Schema.Number,
  /** With board for the job or its order line, not cancelled, oldest first. */
  poNos: Schema.Array(Schema.Int),
  /** New dies and plates for the job's item still to order or not yet in. */
  tooling: Schema.Array(JobToolingStatus),
  ink: Schema.Array(JobInkStatus),
});
export type JobBoardStatus = typeof JobBoardStatus.Type;

/** The job still waits for board: one that has all the sheets it needs does not. */
export const waitsForBoard = (
  status: Pick<JobBoardStatus, "state" | "neededQty" | "heldQty" | "issuedQty">,
): boolean =>
  status.state !== "issued" &&
  status.state !== "not_needed" &&
  (status.neededQty === null || status.heldQty + status.issuedQty < status.neededQty);

/** The board on order is expected after the day the job is planned to run (`arrivesAfterRun`). */
export const boardLateForRun = (
  status: Pick<
    JobBoardStatus,
    "state" | "lastDueOn" | "runsOn" | "neededQty" | "onOrderQty" | "heldQty" | "issuedQty"
  >,
): boolean =>
  waitsForBoard(status) &&
  status.onOrderQty > 0 &&
  arrivesAfterRun(status.lastDueOn, status.runsOn);

export const JobBoardStatusInput = Schema.Struct({
  asOf: IsoDate,
  /** One job (any status); omitted, every open or in-progress job. */
  woNo: Schema.optionalKey(PositiveInt),
});
export type JobBoardStatusInput = typeof JobBoardStatusInput.Type;

/**
 * An outstanding job with no operations, or whose quote had steps nobody has chosen a machine for
 * (its "Not on the route" note).
 */
export const JobWithoutRoute = Schema.Struct({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  dueOn: IsoDate,
  /** Whether it has any operations. */
  hasRoute: Schema.Boolean,
  /** The quoted steps with a machine to choose; empty when there are none. */
  machineToChoose: Schema.String,
});
export type JobWithoutRoute = typeof JobWithoutRoute.Type;

/** The most purchase order lines `stockOnOrder` lists; `total` counts them all. */
export const STOCK_ON_ORDER_LIMIT = 500;

export const StockOnOrderJob = Schema.Struct({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  partNo: Schema.String,
  description: Schema.String,
  dueOn: IsoDate,
  /** Its first step here still to do, planned first; null with none. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** When that step is planned. */
  nextPlannedOn: Schema.NullOr(IsoDate),
  /**
   * The line has not arrived (within the supplier's tolerance), and the job has not got what it
   * needs some other way (issued, held, or free stock of its own stock sheet).
   */
  waiting: Schema.Boolean,
  /**
   * The job waits for this line, and its next step is planned before the line is due (or by `asOf`
   * when it is late, or at all when it has no due date).
   */
  runsBeforeStock: Schema.Boolean,
});

/** No prices. */
export const StockOnOrderLine = Schema.Struct({
  poLineId: RowId,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** `roll` quantities are pounds. */
  kind: Schema.Literals(["board", "roll", "finished", "other"]),
  partNo: Schema.String,
  description: Schema.String,
  /** Of a board; null or empty for anything else. */
  deckle16ths: Schema.NullOr(Schema.Int),
  chop16ths: Schema.NullOr(Schema.Int),
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  outstandingQty: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  late: Schema.Boolean,
  /** Null when it is for stock. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** Through its job or its PO. */
  orderNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  job: Schema.NullOr(StockOnOrderJob),
});
export type StockOnOrderLine = typeof StockOnOrderLine.Type;

export const StockOnOrder = Schema.Struct({
  /**
   * Jobs planned to run before their stock first, then soonest due (no date last); at most
   * `STOCK_ON_ORDER_LIMIT`.
   */
  lines: Schema.Array(StockOnOrderLine),
  total: Schema.Int,
  /**
   * Every job that waits for stock on order and has not started, which the planning board can leave
   * out.
   */
  waitingJobs: Schema.Array(Schema.Int),
});
export type StockOnOrder = typeof StockOnOrder.Type;

/** A supplier's price on file for the part, per its unit. */
export const BoughtInSupplierPrice = Schema.Struct({
  supplierCode: AccountCode,
  supplierName: Schema.String,
  /** Null for staff without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  /** The supplier's currency, which `price` is in, and C$ per one unit of it; null without a rate. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  unitCode: Schema.String,
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
});

export const BoughtInLineToOrder = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: Schema.Int,
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** `supplier_despatch`: the supplier ships it; it is received first. */
  boughtInType: Schema.NullOr(Schema.String),
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** On PO lines not cancelled, received or not. */
  orderedQty: Schema.Number,
  /** The quantity less what is ordered or has shipped. */
  toOrderQty: Schema.Number,
  /** Held for no job, so it may ship instead. */
  freeStock: Schema.Number,
  dueOn: IsoDate,
  /** Cheapest first. */
  suppliers: Schema.Array(BoughtInSupplierPrice),
  /**
   * What the item's quote counted on it costing, each in C$, at the quantity ordered. Null without
   * one, or without `costs.view`.
   */
  quotedCostEach: Schema.NullOr(Schema.Number),
});
export type BoughtInLineToOrder = typeof BoughtInLineToOrder.Type;

export const ConfirmedBoughtInLine = Schema.Struct({
  salesOrderLineId: RowId,
  supplierCode: AccountCode,
  quantity: Positive.check(atMost("quantity")),
  /** Per `unitCode`; defaults to the supplier's price on file. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the unit of the supplier's price on file, else each. */
  unitCode: Schema.optionalKey(Schema.String),
  /** Defaults to the order line's due date. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type ConfirmedBoughtInLine = typeof ConfirmedBoughtInLine.Type;

/** In `literals.ts`, where the page's redirect can read them. */
export { TO_ORDER_TAB_PERMISSIONS, toOrderTabs } from "./literals.ts";
export type ToOrderTab = (typeof toOrderTabs)[number];

/**
 * Worked out as the dashboard's queues are, so a tab and its "Waiting on you" tile agree. Null for
 * a tab the user cannot open.
 */
export const ToOrderCounts = Schema.Struct({
  /** Outstanding jobs whose board is still to order. */
  board: Schema.NullOr(Schema.Int),
  /** Sizes below their minimum or at their re-order level. */
  stockSheets: Schema.NullOr(Schema.Int),
  /** Grades and widths below their minimum or short for open jobs. */
  rolls: Schema.NullOr(Schema.Int),
  /**
   * Short for open jobs, or stock ink below its minimum. An ink that is both counts once here, but
   * in each of the dashboard's two queues.
   */
  ink: Schema.NullOr(Schema.Int),
  /** New dies and plates to order, and tools needing repair that orders need. */
  tooling: Schema.NullOr(Schema.Int),
  /** Stocked sizes with a suggested order above 0. */
  emptyPallets: Schema.NullOr(Schema.Int),
  /** Of every type (`listPurchaseOrdersNotSent`). */
  notSent: Schema.NullOr(Schema.Int),
});
export type ToOrderCounts = typeof ToOrderCounts.Type;

export const PurchaseOrderKind = Schema.Literals(purchaseOrderKinds);
export type PurchaseOrderKind = typeof PurchaseOrderKind.Type;

/**
 * An open PO not yet printed or marked as sent. POs brought over from the old system and untouched
 * since are left out: the old system sent them.
 */
export const PurchaseOrderNotSent = Schema.Struct({
  poNo: PositiveInt,
  kind: PurchaseOrderKind,
  type: PurchaseOrderType,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  createdByName: Schema.NullOr(Schema.String),
  lineCount: Schema.Int,
  /** Of its open lines. */
  earliestDueOn: Schema.NullOr(IsoDate),
});
export type PurchaseOrderNotSent = typeof PurchaseOrderNotSent.Type;

export class QueueRpcs extends RpcGroup.make(
  Rpc.make("workQueues", {
    /**
     * Whose turn it is (docs/quote-to-invoice-gaps.md, "Across every step"). Each count is null for
     * staff who do not act on it.
     */

    payload: {
      /** The caller's business date: what is late is due before it. */
      asOf: IsoDate,
    },
    success: WorkQueues,
  }),
  Rpc.make("toOrderCounts", {
    payload: {},
    success: ToOrderCounts,
  }),
  /** Oldest first. */
  Rpc.make("listPurchaseOrdersNotSent", {
    payload: {},
    success: Schema.Array(PurchaseOrderNotSent),
  }),
  Rpc.make("jobBoardStatus", {
    payload: JobBoardStatusInput,
    success: Schema.Array(JobBoardStatus),
  }),
  /** Due first. */
  Rpc.make("listJobsWithoutRoute", {
    payload: {},
    success: Schema.Array(JobWithoutRoute),
  }),
  /**
   * Leaves out what is no stock (lines with no part, sundries for no job) and work suppliers do,
   * which `listOutwork` lists.
   */
  Rpc.make("stockOnOrder", {
    payload: { asOf: IsoDate },
    success: StockOnOrder,
  }),
  Rpc.make("listBoughtInLinesToOrder", {
    payload: {},
    success: Schema.Array(BoughtInLineToOrder),
  }),
  /**
   * One back-to-back PO per supplier and sales order, each line for its order line. Refuses a line
   * with nothing left to order.
   */
  Rpc.make("raiseBoughtInPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedBoughtInLine).check(Schema.isMinLength(1)),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
).middleware(Authentication) {}
