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
 * Whose turn it is (docs/quote-to-invoice-gaps.md, "Across every step"): how many things wait
 * at each hand-off from quote to invoice, a job's board, the jobs Planning cannot see, and the
 * bought-in order lines the buyer still has to order.
 */

// ---------------------------------------------------------------------------
// Work queues

export const WorkQueuesInput = Schema.Struct({
  /** "Today" (the caller's business date): what is late is due before it. */
  asOf: IsoDate,
});
export type WorkQueuesInput = typeof WorkQueuesInput.Type;

/**
 * How many things wait at each hand-off. A count is null for staff who do not act on it (they
 * lack the permission of the action that clears it), so the dashboard shows each person only
 * their own queues.
 */
export const WorkQueues = Schema.Struct({
  /** Quotes waiting for the signed-in user's approval (`quotes.approve`). */
  quotesToApprove: Schema.NullOr(Schema.Int),
  /** Quotes won and not made into items yet (`estimating.edit`). */
  quotesToConvert: Schema.NullOr(Schema.Int),
  /** Current specs whose latest version is pending or unapproved (`quotes.approve`). */
  specsToApprove: Schema.NullOr(Schema.Int),
  /** Open orders never acknowledged, or changed since (`orders.edit`). */
  ordersToAcknowledge: Schema.NullOr(Schema.Int),
  /** Jobs Board to order lists: board to order, or short of it (`purchasing.edit`). */
  jobsNeedingBoard: Schema.NullOr(Schema.Int),
  /** Jobs sent for a board decision, waiting for it (`purchasing.decide`). */
  boardDecisionsAwaiting: Schema.NullOr(Schema.Int),
  /** Board decisions made, waiting for the PO or the job sheet (`purchasing.edit`). */
  boardDecisionsToProcess: Schema.NullOr(Schema.Int),
  /** Board decisions sent back to the office with a question (`orders.edit`). */
  boardDecisionsReturned: Schema.NullOr(Schema.Int),
  /** Open bought-in order lines with something still to order (`purchasing.edit`). */
  boughtInToOrder: Schema.NullOr(Schema.Int),
  /**
   * Stock board sizes below their minimum or at their re-order level, counting what is on order
   * for stock (`purchasing.edit`).
   */
  stockBoardToReorder: Schema.NullOr(Schema.Int),
  /**
   * Roll grades and widths below their minimum on hand, or with more open job demand than on
   * hand and on order (`purchasing.edit`): Roll stock to order.
   */
  rollStockToOrder: Schema.NullOr(Schema.Int),
  /** Inks whose free stock plus on order does not cover open jobs (`purchasing.edit`): Ink to order. */
  inkToOrder: Schema.NullOr(Schema.Int),
  /** Stock inks below their minimum or at their re-order level (`purchasing.edit`). */
  inkBelowMinimum: Schema.NullOr(Schema.Int),
  /** Open stock-board POs not printed or sent yet (`purchasing.edit`). */
  stockBoardOrdersToPrint: Schema.NullOr(Schema.Int),
  /** Open board POs for jobs not printed or sent yet (`purchasing.edit`). */
  jobBoardOrdersToPrint: Schema.NullOr(Schema.Int),
  /**
   * Open PO lines expected before `asOf`: by the ETA the supplier gave, else the due date
   * (`purchasing.edit`).
   */
  latePurchaseOrderLines: Schema.NullOr(Schema.Int),
  /** Pallets of board held for outstanding jobs with none issued yet (`production.book`). */
  boardToIssue: Schema.NullOr(Schema.Int),
  /**
   * Jobs with goods made and not all booked to stock, or finished with nothing counted
   * (`production.book`): `pageWorksOrders` with `toBookToStock`.
   */
  jobsToBookToStock: Schema.NullOr(Schema.Int),
  /**
   * Deliveries with something left to ship and stock to ship it, each call-off its own
   * (`despatch.edit`): the rows of `pageDespatchableLines`.
   */
  linesReadyToShip: Schema.NullOr(Schema.Int),
  /** Confirmed despatches without their signed proof of delivery (`despatch.edit`). */
  despatchesMissingProof: Schema.NullOr(Schema.Int),
  /**
   * Deliveries short, damaged or refused, and carrier or pickup loads not delivered, with no
   * return, credit or "nothing more needed" yet (`despatch.edit`, `orders.edit` or
   * `invoices.issue`).
   */
  deliveriesWithProblem: Schema.NullOr(Schema.Int),
  /** Goods customers sent back that nobody has credited, nor said need no credit (`invoices.credit`). */
  returnsToCredit: Schema.NullOr(Schema.Int),
  /** BOLs drivers collected empty pallets on, waiting for a credit or a reason (`invoices.credit`). */
  palletsToCredit: Schema.NullOr(Schema.Int),
  /** Open orders to be paid for before they ship, with no payment recorded (`credit.override`). */
  ordersToPrepay: Schema.NullOr(Schema.Int),
  /** Pickups packed and waiting for the customer (`despatch.edit` or `orders.edit`). */
  pickupsWaiting: Schema.NullOr(Schema.Int),
  /** Customers' quote and order requests waiting for an answer (`estimating.edit`). */
  customerRequests: Schema.NullOr(Schema.Int),
  /** Quote requests with no quote sent yet: to be priced (`estimating.edit`). */
  quoteRequestsToPrice: Schema.NullOr(Schema.Int),
  /** Those of them due before `asOf` (`estimating.edit`). */
  quoteRequestsLate: Schema.NullOr(Schema.Int),
  /** Open CRM tasks assigned to the signed-in user, due on or before `asOf` (`sales.edit`). */
  myCrmTasksDue: Schema.NullOr(Schema.Int),
  /** Quotes sent and not yet won or lost: the customer's answer to chase (`estimating.edit`). */
  quotesAwaitingReply: Schema.NullOr(Schema.Int),
  /** Samples asked for with no job making them yet (`estimating.edit`). */
  samplesToMake: Schema.NullOr(Schema.Int),
  /** Samples made and not sent to the customer yet (`estimating.edit`). */
  samplesToSend: Schema.NullOr(Schema.Int),
  /** Samples with the customer, waiting for their verdict (`estimating.edit`). */
  samplesAwaitingReply: Schema.NullOr(Schema.Int),
  /** In-house steps of open jobs planned before `asOf` and not done (`production.edit`). */
  planArrears: Schema.NullOr(Schema.Int),
  /** Open jobs with no operations, so on no machine's plan (`production.edit`). */
  jobsWithoutRoute: Schema.NullOr(Schema.Int),
  /**
   * Open PO lines expected here on `asOf`, by the supplier's last date, else the due date: that
   * day's rows of `listExpectedDeliveries` (`goods.receive`).
   */
  goodsDueToday: Schema.NullOr(Schema.Int),
  /** Supplier follow-ups raised at goods in and not cleared (`purchasing.edit`). */
  supplierFollowUps: Schema.NullOr(Schema.Int),
  /** Delivery and collection trips dated `asOf` that are not done (`despatch.edit`). */
  tripsToday: Schema.NullOr(Schema.Int),
  /** Pending invoices and credit notes, not issued yet (`invoices.issue`). */
  invoicesToIssue: Schema.NullOr(Schema.Int),
  /** Issued invoices and credit notes not yet posted to QuickBooks (`invoices.issue`). */
  invoicesToPost: Schema.NullOr(Schema.Int),
  /**
   * Goods billed ahead and deposits the customer paid that will not ship: the order line closed
   * short, or the order is done (`invoices.credit`).
   */
  billedNotShipped: Schema.NullOr(Schema.Int),
  /** Supplier invoices entered and not yet posted (`invoices.issue`). */
  supplierInvoicesToPost: Schema.NullOr(Schema.Int),
  /**
   * New dies and plates won quotes need, with no tooling PO yet (Tooling to order,
   * `purchasing.edit`).
   */
  toolingToOrder: Schema.NullOr(Schema.Int),
  /** Open tooling POs not yet printed or sent to the supplier (`purchasing.edit`). */
  toolingPosNotSent: Schema.NullOr(Schema.Int),
  /**
   * Dies and plates flagged as needing repair that an open order line or job needs, not yet on
   * a tooling PO to repair or replace them (Trello card 105, `purchasing.edit`).
   */
  toolingToRepair: Schema.NullOr(Schema.Int),
  /**
   * Open sundry POs not yet marked as sent (or printed) to the supplier, leaving out orders
   * brought over from the old system (`purchasing.edit`).
   */
  sundryPosNotSent: Schema.NullOr(Schema.Int),
  /**
   * Problems reported from the shop floor tablets not fixed yet (docs/floor-problems.md): for
   * the staff who act on them (`production.edit`, `production.book` or `purchasing.edit`).
   */
  floorProblemsOpen: Schema.NullOr(Schema.Int),
});
export type WorkQueues = typeof WorkQueues.Type;

/**
 * Who sees each queue: the permission of the action that clears it (deciding a quote,
 * approving a spec, marking the acknowledgement sent, raising a PO, deciding where a job's
 * board comes from, answering a decision sent back, issuing board, booking to
 * stock, despatching, uploading the proof of delivery, completing a CRM task, recording a
 * quote's or sample's outcome, planning a job, receiving goods, running a trip, issuing and
 * posting invoices).
 */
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

/** Whether someone who holds `can` sees queue `key`: any one of its permissions will do. */
export const canSeeQueue = (
  key: keyof WorkQueues,
  can: (permission: Permission) => boolean,
): boolean => {
  const needs: Permission | ReadonlyArray<Permission> = QUEUE_PERMISSIONS[key];
  return typeof needs === "string" ? can(needs) : needs.some(can);
};

// ---------------------------------------------------------------------------
// A job's board

/**
 * A die or plate set a job waits for (Trello card 69): proposed and not ordered yet, or on a
 * tooling PO line not yet received (late once its due date has passed); or the die or plates
 * its item names, flagged as needing repair (`repair`, Trello card 105).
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
 * An ink a job prints with that is not in yet (docs/ink.md): not enough on hand or on order
 * for its open jobs (`to_order`), or covered only by what is on order (`on_order`, `late` once
 * due before today). Planning should not run the job before it is in.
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
  /** Earliest due date of the board still on order; null when none is. */
  dueOn: Schema.NullOr(IsoDate),
  /** The day the last of the board on order is expected; null when none is. */
  lastDueOn: Schema.NullOr(IsoDate),
  /** The day of the first of our own steps not done yet that is planned; null when none is. */
  runsOn: Schema.NullOr(IsoDate),
  /** Sheets the job needs in all, a laminated one's inner sleeves aside; null when it needs none, or how many isn't known. */
  neededQty: Schema.NullOr(Schema.Number),
  /** Sheets on open PO lines for the job, not yet received. */
  onOrderQty: Schema.Number,
  /** Sheets on pallets held for the job. */
  heldQty: Schema.Number,
  /** Sheets issued to the job, net of returns. */
  issuedQty: Schema.Number,
  /** Purchase orders with board for the job (or its order line), not cancelled, oldest first. */
  poNos: Schema.Array(Schema.Int),
  /**
   * New dies and plates for the job's item still to order or not yet in: proposals for its
   * sales order (or item) with no PO, and open tooling PO lines for its item.
   */
  tooling: Schema.Array(JobToolingStatus),
  /** Inks the job's item prints with that are not in yet: to order, or on order. */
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

/**
 * The board on order is expected after the day the job is planned to run (`arrivesAfterRun`). A
 * job that has all the sheets it needs, whatever else is on order, is not waiting.
 */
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

// ---------------------------------------------------------------------------
// Jobs Planning cannot see

/**
 * An outstanding job that is not wholly on the plan: it has no operations, or its quote had steps
 * nobody has chosen a machine for (its "Not on the route" note).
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

// ---------------------------------------------------------------------------
// Stock on order

/** The most purchase order lines `stockOnOrder` lists; `total` counts them all. */
export const STOCK_ON_ORDER_LIMIT = 500;

/** The job a line on order is for, and whether the line holds it up. */
export const StockOnOrderJob = Schema.Struct({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  partNo: Schema.String,
  description: Schema.String,
  dueOn: IsoDate,
  /** Its first step here still to do, planned first; null with none. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** When that step is planned; null when it has no day. */
  nextPlannedOn: Schema.NullOr(IsoDate),
  /**
   * The job still needs this line: it is open or in progress, the line has not arrived (within
   * the supplier's tolerance), and the job has not got what it needs some other way (issued to
   * it, held for it, or free stock of its own stock sheet).
   */
  waiting: Schema.Boolean,
  /**
   * The job waits for this line, and its next step is planned before the line is due (or by
   * `asOf` when the line is late, or at all when the line has no due date).
   */
  runsBeforeStock: Schema.Boolean,
});
export type StockOnOrderJob = typeof StockOnOrderJob.Type;

/** A purchase order line for stock that has not all arrived. No prices. */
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
  /** A board's sheet, its grade and flute; null or empty for anything else. */
  deckle16ths: Schema.NullOr(Schema.Int),
  chop16ths: Schema.NullOr(Schema.Int),
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  /** Still to come. */
  outstandingQty: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  /** Due before `asOf`. */
  late: Schema.Boolean,
  /** The customer of its job or sales order; null when it is for stock. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The sales order it is for, through its job or its PO; null with none. */
  orderNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  /** Null when it is for no job: ordered for stock. */
  job: Schema.NullOr(StockOnOrderJob),
});
export type StockOnOrderLine = typeof StockOnOrderLine.Type;

export const StockOnOrder = Schema.Struct({
  /**
   * Jobs planned to run before their stock first, then by the day due, soonest first (no date
   * last); at most `STOCK_ON_ORDER_LIMIT`.
   */
  lines: Schema.Array(StockOnOrderLine),
  /** Every line on order, listed or not. */
  total: Schema.Int,
  /**
   * Every job that waits for stock on order and has not started (job numbers, in order): the
   * ones the planning board can leave out.
   */
  waitingJobs: Schema.Array(Schema.Int),
});
export type StockOnOrder = typeof StockOnOrder.Type;

// ---------------------------------------------------------------------------
// Bought-in order lines to order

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
export type BoughtInSupplierPrice = typeof BoughtInSupplierPrice.Type;

/** An open bought-in order line with something still to order from a supplier. */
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
  /** `receive_to_stock`, or `supplier_despatch` (the supplier ships it; it is received first). */
  boughtInType: Schema.NullOr(Schema.String),
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** On PO lines for the order line that are not cancelled, received or not. */
  orderedQty: Schema.Number,
  /** What is left to order: the quantity less what is ordered or has shipped. */
  toOrderQty: Schema.Number,
  /** Stock of the part not held for any job, which may ship instead. */
  freeStock: Schema.Number,
  dueOn: IsoDate,
  /** The suppliers with a price on file for the part, cheapest first. */
  suppliers: Schema.Array(BoughtInSupplierPrice),
  /**
   * What the item's quote counted on it costing, each in C$, at the quantity ordered: something
   * to check a supplier's price against when none is on file. Null without one, or without
   * `costs.view`.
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

// ---------------------------------------------------------------------------
// To order (Trello card 117)

/**
 * The "To order" page's tabs and who may open each (`toOrderTabs`, `TO_ORDER_TAB_PERMISSIONS`
 * in `literals.ts`, where the page's redirect can read them).
 */
export { TO_ORDER_TAB_PERMISSIONS, toOrderTabs } from "./literals.ts";
export type ToOrderTab = (typeof toOrderTabs)[number];

/**
 * How many things wait on each "To order" tab, worked out as the dashboard's queues work them
 * out, so a tab and its "Waiting on you" tile agree. Null for a tab the user cannot open
 * (`TO_ORDER_TAB_PERMISSIONS`).
 */
export const ToOrderCounts = Schema.Struct({
  /** Outstanding jobs whose board is still to order: the "Jobs needing board" queue. */
  board: Schema.NullOr(Schema.Int),
  /** Stock sheet sizes below their minimum or at their re-order level ("Stock board below min"). */
  stockSheets: Schema.NullOr(Schema.Int),
  /** Roll grades and widths below their minimum or short for open jobs ("Roll stock to order"). */
  rolls: Schema.NullOr(Schema.Int),
  /**
   * Inks Ink to order lists: short for open jobs, or stock ink below its minimum. An ink that is
   * both counts once (the "Ink to order" and "Ink below minimum" queues count it in each).
   */
  ink: Schema.NullOr(Schema.Int),
  /** New dies and plates to order, and tools needing repair that orders need. */
  tooling: Schema.NullOr(Schema.Int),
  /** Stocked pallet sizes Pallets to order suggests ordering (a suggested order above 0). */
  emptyPallets: Schema.NullOr(Schema.Int),
  /** Open POs of every type not yet printed or marked as sent (`listPurchaseOrdersNotSent`). */
  notSent: Schema.NullOr(Schema.Int),
});
export type ToOrderCounts = typeof ToOrderCounts.Type;

/** What a PO buys, as the "POs not sent" list names it (`purchaseOrderKinds`). */
export const PurchaseOrderKind = Schema.Literals(purchaseOrderKinds);
export type PurchaseOrderKind = typeof PurchaseOrderKind.Type;

/**
 * An open PO raised and not yet printed or marked as sent to the supplier. POs brought over
 * from the old system and untouched since are left out: the old system sent them.
 */
export const PurchaseOrderNotSent = Schema.Struct({
  poNo: PositiveInt,
  kind: PurchaseOrderKind,
  type: PurchaseOrderType,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** Who raised it; null when not kept. */
  createdByName: Schema.NullOr(Schema.String),
  /** Lines not cancelled. */
  lineCount: Schema.Int,
  /** The earliest due date of its open lines; null when none has one. */
  earliestDueOn: Schema.NullOr(IsoDate),
});
export type PurchaseOrderNotSent = typeof PurchaseOrderNotSent.Type;

// ---------------------------------------------------------------------------
// The group

export class QueueRpcs extends RpcGroup.make(
  /** The dashboard's queues: counts only, each null for staff who do not act on it. */
  Rpc.make("workQueues", {
    payload: WorkQueuesInput,
    success: WorkQueues,
  }),
  /** How many things wait on each "To order" tab: counts only, null for a tab not the user's. */
  Rpc.make("toOrderCounts", {
    payload: {},
    success: ToOrderCounts,
  }),
  /** Open POs of every type not yet printed or marked as sent, oldest first. */
  Rpc.make("listPurchaseOrdersNotSent", {
    payload: {},
    success: Schema.Array(PurchaseOrderNotSent),
  }),
  /** Where the board is for one job, or for every outstanding job. */
  Rpc.make("jobBoardStatus", {
    payload: JobBoardStatusInput,
    success: Schema.Array(JobBoardStatus),
  }),
  /** Outstanding jobs with no operations, or with steps whose machine is to be chosen, due first. */
  Rpc.make("listJobsWithoutRoute", {
    payload: {},
    success: Schema.Array(JobWithoutRoute),
  }),
  /**
   * Stock bought and not yet here: purchase order lines not fully received, closed or cancelled.
   * Leaves out what is no stock (lines with no part, sundries for no job) and work suppliers do
   * (outside steps, items bought whole for an order), which `listOutwork` lists.
   */
  Rpc.make("stockOnOrder", {
    payload: { asOf: IsoDate },
    success: StockOnOrder,
  }),
  /** Open bought-in order lines still to order, due first. */
  Rpc.make("listBoughtInLinesToOrder", {
    payload: {},
    success: Schema.Array(BoughtInLineToOrder),
  }),
  /**
   * Raises back-to-back POs for the bought-in order lines a buyer confirmed: one per supplier
   * and sales order, each line for its order line. Refuses a line with nothing left to order.
   */
  Rpc.make("raiseBoughtInPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedBoughtInLine).pipe(Schema.check(Schema.isMinLength(1))),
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
