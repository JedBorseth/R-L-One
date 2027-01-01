import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, businessDate, FlagIds, IsoDate, RowId } from "./Common.ts";
import { NotOnTimeWhy } from "./Delivery.ts";
import { InvoiceSummary, InvoiceType } from "./Invoice.ts";
import { orderStages } from "./literals.ts";
import { WorksOrderStatus } from "./Production.ts";
import { SupplierCode } from "./Supplier.ts";

/**
 * Figures the overview screens (the dashboard, the order book and the invoice register)
 * show, worked out by the database instead of in the browser over every row. A screen that
 * only needs counts and totals asks for these and lists rows only where it shows them.
 */

/** A calendar month, "YYYY-MM". */
export const MonthKey = Schema.String.pipe(Schema.check(Schema.isPattern(/^\d{4}-\d{2}$/)));

/** How many calendar months a summary covers, ending with the month of `asOf`. */
const SummaryMonths = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 24 })));

export const SummaryInput = Schema.Struct({
  /** "Today" for the figures (the caller's business date). */
  asOf: IsoDate,
  months: SummaryMonths,
});
export type SummaryInput = typeof SummaryInput.Type;

// ---------------------------------------------------------------------------
// Order book

export const OrderMonth = Schema.Struct({
  month: MonthKey,
  /** Orders dated in the month up to `asOf`, cancelled ones left out, as in `OrdersTaken`. */
  orders: Schema.Int,
  /** Value of the month's orders that are not cancelled (order intake). */
  intakeValue: Schema.Number,
});
export type OrderMonth = typeof OrderMonth.Type;

/** An open order with a line past its due date. */
export const LateOrder = Schema.Struct({
  orderNo: Schema.Int,
  /** The customer's PO; empty without one. */
  customerPo: Schema.String,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** Earliest due date of an open line (a line with call-offs: its next unshipped one). */
  nextDueOn: IsoDate,
  outstandingValue: Schema.Number,
});
export type LateOrder = typeof LateOrder.Type;

export const OrderBookSummary = Schema.Struct({
  /** Oldest month first, ending with the month of `asOf`. */
  months: Schema.Array(OrderMonth),
  /** Orders of last month up to the same day of the month as `asOf`, counted as `months` are. */
  lastMonthToDate: Schema.optionalKey(Schema.Int),
  open: Schema.Struct({
    count: Schema.Int,
    /** Value still to despatch on open lines. */
    outstandingValue: Schema.Number,
    /** Customers with an open order. */
    customers: Schema.Int,
  }),
  /** Open orders whose earliest open line was due before `asOf`, most overdue first. */
  late: Schema.Struct({ count: Schema.Int, oldest: Schema.Array(LateOrder) }),
  /** Open orders whose earliest open line is due from `asOf` to seven days on. */
  dueThisWeek: Schema.Int,
  /**
   * Open lines with quantity due before `asOf` and not shipped, and that quantity's value.
   * A line with call-offs counts its instalments on their own dates.
   */
  overdueLines: Schema.Struct({ count: Schema.Int, value: Schema.Number }),
});
export type OrderBookSummary = typeof OrderBookSummary.Type;

// ---------------------------------------------------------------------------
// Dashboard

/** An open job (works order) past its due date. */
export const LateJob = Schema.Struct({
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: IsoDate,
  status: WorksOrderStatus,
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
});
export type LateJob = typeof LateJob.Type;

/** An open order line with quantity left to despatch, past its due date. */
export const LateOrderLine = Schema.Struct({
  orderNo: Schema.Int,
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  partNo: Schema.String,
  /** The oldest date missed: the line's due date, or its next unshipped call-off's. */
  dueOn: IsoDate,
  /** What was due by now and has not shipped: of a blanket line, only the overdue call-offs. */
  outstandingQty: Schema.Number,
  outstandingValue: Schema.Number,
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
});
export type LateOrderLine = typeof LateOrderLine.Type;

/** Orders dated in a period, cancelled ones left out, and their value. */
export const OrdersTaken = Schema.Struct({
  /** First day of the period. */
  from: IsoDate,
  count: Schema.Int,
  value: Schema.Number,
});
export type OrdersTaken = typeof OrdersTaken.Type;

export const DashboardSummaryInput = Schema.Struct({
  /** "Today" for the figures (the caller's business date). */
  asOf: IsoDate,
});
export type DashboardSummaryInput = typeof DashboardSummaryInput.Type;

/** How many of the most overdue jobs and order lines the dashboard summary names. */
export const DASHBOARD_LATE_LISTED = 5;

/** How many days of production load, from `asOf`, the dashboard summary counts. */
export const DASHBOARD_LOAD_DAYS = 14;

/**
 * The figures people check every day (go-live questionnaire R3, "late job, total orders"):
 * what is late on the shop floor and in the order book, the orders taken today, this week
 * and this month, the open order book, and the jobs in production.
 */
export const DashboardSummary = Schema.Struct({
  /** Open and in-progress jobs due before `asOf`, the most overdue first. */
  lateJobs: Schema.Struct({ count: Schema.Int, oldest: Schema.Array(LateJob) }),
  /** Open order lines with quantity left to despatch, due before `asOf`, oldest first. */
  lateLines: Schema.Struct({
    count: Schema.Int,
    value: Schema.Number,
    oldest: Schema.Array(LateOrderLine),
  }),
  ordersTaken: Schema.Struct({
    today: OrdersTaken,
    /** From the Monday of `asOf`'s week. */
    week: OrdersTaken,
    /** From the first of `asOf`'s month. */
    month: OrdersTaken,
  }),
  openBook: Schema.Struct({
    orders: Schema.Int,
    lines: Schema.Int,
    /** Value still to despatch on open lines. */
    value: Schema.Number,
  }),
  jobs: Schema.Struct({
    inProgress: Schema.Int,
    open: Schema.Int,
    /** Outstanding jobs per day from `asOf`, by planned date (else due date). */
    load: Schema.Array(Schema.Struct({ day: IsoDate, jobs: Schema.Int })),
  }),
});
export type DashboardSummary = typeof DashboardSummary.Type;

// ---------------------------------------------------------------------------
// Invoices

export const InvoiceMonth = Schema.Struct({
  month: MonthKey,
  /** Goods value of invoices and manual invoices (not void). */
  invoiced: Schema.Number,
  /** Goods value of credit notes (not void), as a positive number. */
  credited: Schema.Number,
});
export type InvoiceMonth = typeof InvoiceMonth.Type;

/** Documents waiting on accounting: count, total with tax (credits negative), oldest. */
export const InvoiceQueue = Schema.Struct({
  count: Schema.Int,
  total: Schema.Number,
  /** Days since the oldest one's invoice date; null when there are none. */
  oldestDays: Schema.NullOr(Schema.Int),
});
export type InvoiceQueue = typeof InvoiceQueue.Type;

export const InvoiceTypeMonth = Schema.Struct({
  type: InvoiceType,
  count: Schema.Int,
  goods: Schema.Number,
  tax: Schema.Number,
});
export type InvoiceTypeMonth = typeof InvoiceTypeMonth.Type;

export const CustomerSales = Schema.Struct({
  customerCode: AccountCode,
  customerName: Schema.String,
  /** Invoiced goods less credit notes over the summary's months. */
  netGoods: Schema.Number,
});
export type CustomerSales = typeof CustomerSales.Type;

export const InvoiceSummaryInput = Schema.Struct({
  ...SummaryInput.fields,
  /** How many customers `topCustomers` lists (0 for none). */
  topCustomers: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 50 }))),
});
export type InvoiceSummaryInput = typeof InvoiceSummaryInput.Type;

export const InvoiceRegisterSummary = Schema.Struct({
  /**
   * Oldest month first, ending with the month of `asOf`, up to that day: a document dated ahead
   * counts once its day comes. Only issued and posted documents count, here and in every figure
   * but the two queues, as in the finance reports.
   */
  months: Schema.Array(InvoiceMonth),
  /** Net goods of last month up to the same day of the month as `asOf`. */
  lastMonthToDate: Schema.Number,
  toIssue: InvoiceQueue,
  awaitingPosting: InvoiceQueue,
  /** The month of `asOf` by document type; tax of credit notes positive. */
  thisMonthByType: Schema.Array(InvoiceTypeMonth),
  /** Highest net goods first, customers with net sales above zero only. */
  topCustomers: Schema.Array(CustomerSales),
});
export type InvoiceRegisterSummary = typeof InvoiceRegisterSummary.Type;

// ---------------------------------------------------------------------------
// Morning numbers

/**
 * Deliveries against their due dates. A delivery is an order line, or one instalment of a line
 * called off in instalments, counted once in the period of its latest despatch (cancelled
 * despatch notes left out). It is on time when that despatch was on or before its due date.
 *
 * One past its due date with some still to ship is late, however old: it counts now, in every
 * period that runs to `asOf`, by the rule of the late order lines (`DashboardSummary.lateLines`).
 * Without them a late line would count against us only once it went.
 */
export const OnTimeShipping = Schema.Struct({
  /** First day of the period; it runs to `asOf`. */
  from: IsoDate,
  /** Shipped in the period and not still owing goods that are late. */
  delivered: Schema.Int,
  onTime: Schema.Int,
  /** Late now with some still to ship. */
  overdue: Schema.Int,
  /** Those of `overdue` that were due before the period (`carriedOver`). */
  carriedOver: Schema.optionalKey(Schema.Int),
  /** On time / (delivered + overdue), by `onTimeRate`: null when there is none to show. */
  rate: Schema.NullOr(Schema.Number),
});
export type OnTimeShipping = typeof OnTimeShipping.Type;

/**
 * Whether on-time shipping has a share for the days from `from`: not while the first of them is
 * still to come. All it counts then is what is late now, which would read as 0%. No first day has
 * long started. The one rule for the tile, the report and the shipped lines.
 */
export const onTimeStarted = (from: string | undefined, today: string = businessDate()) =>
  from === undefined || from <= today;

/** Whether a delivery was late before the days from `from` began, and still has some to ship. */
export const carriedOver = (
  delivery: { readonly result: OnTimeResult; readonly dueOn: string },
  from: string,
) => delivery.result === "not_shipped" && delivery.dueOn < from;

/**
 * The share on time of the days from `from`, or null when they have none to show: not started, or
 * nothing of their own counted yet. Lines carried over from before count against them, as they are
 * late today, but alone they say nothing of these days: a new month would open at 0%.
 */
export const onTimeRate = (
  from: string | undefined,
  figure: { readonly onTime: number; readonly counted: number; readonly carriedOver: number },
  today: string = businessDate(),
) =>
  onTimeStarted(from, today) && figure.counted > figure.carriedOver
    ? figure.onTime / figure.counted
    : null;

/**
 * The deliveries `OnTimeShipping` counts for these days, both included, up to today at most. Of days
 * that haven't started (`onTimeStarted`), those late now with some still to ship.
 */
export const OnTimeDeliveriesInput = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  customerCode: Schema.optionalKey(AccountCode),
});
export type OnTimeDeliveriesInput = typeof OnTimeDeliveriesInput.Type;

/**
 * How a delivery counts: `on_time` for it, the rest against it. `late` arrived after its due date
 * or is still on its way past it, `not_delivered` was refused or brought back, and `not_shipped`
 * is late with some still to ship (`OnTimeShipping.overdue`).
 */
export const OnTimeResult = Schema.Literals(["on_time", "late", "not_delivered", "not_shipped"]);
export type OnTimeResult = typeof OnTimeResult.Type;

/** One delivery `OnTimeShipping` counts: an order line, or one instalment of it. */
export const OnTimeDelivery = Schema.Struct({
  salesOrderLineId: RowId,
  /** The instalment it is, with its place in the schedule; null for a line with none. */
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  orderNo: RowId,
  lineNo: RowId,
  customerPo: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  /** The day first promised; of one not all shipped, the day it is due now. */
  dueOn: IsoDate,
  /** Its latest despatch and that BOL; null on one not all shipped. */
  shippedOn: Schema.NullOr(IsoDate),
  despatchNo: Schema.NullOr(RowId),
  /** The day the last of it arrived; null while it is on its way, refused or not all shipped. */
  deliveredOn: Schema.NullOr(IsoDate),
  /** What is still to ship of one not all shipped, else 0. */
  toShip: Schema.Number,
  result: OnTimeResult,
  /** Days past its due date, negative when early; null when it was not delivered. */
  daysLate: Schema.NullOr(Schema.Int),
  /**
   * Why one shipped is late or not delivered (`notOnTimeText`), of the BOL that decided it; null
   * when it is neither, or not all shipped.
   */
  why: Schema.optionalKey(Schema.NullOr(NotOnTimeWhy)),
});
export type OnTimeDelivery = typeof OnTimeDelivery.Type;

/** Down hours on one reason or machine. */
export const DowntimeShare = Schema.Struct({
  /** The reason or machine code; null for down hours booked without a reason. */
  code: Schema.NullOr(Schema.String),
  description: Schema.String,
  hours: Schema.Number,
});
export type DowntimeShare = typeof DowntimeShare.Type;

/** Down hours booked from the Monday of `asOf`'s week to `asOf`. */
export const WeekDowntime = Schema.Struct({
  from: IsoDate,
  hours: Schema.Number,
  stops: Schema.Int,
  /** The reason with the most down hours; null with none. */
  topReason: Schema.NullOr(DowntimeShare),
  /** The machine with the most down hours; null with none. */
  worstMachine: Schema.NullOr(DowntimeShare),
});
export type WeekDowntime = typeof WeekDowntime.Type;

/** Quotes the customer accepted (marked won) in a period, and their value. */
export const QuotesWon = Schema.Struct({
  from: IsoDate,
  count: Schema.Int,
  /** Each quote's largest quantity break, as the quote pipeline values it. */
  value: Schema.Number,
});
export type QuotesWon = typeof QuotesWon.Type;

/**
 * Standard hours against hours booked in the last seven days: the Production efficiency
 * report's total for the same dates (`efficiencyOf`), so the figure and the report it opens
 * are one calculation. Steps with no run speed, or no hours booked, are left out.
 */
export const PlantEfficiency = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  /** Job steps measured. */
  operations: Schema.Int,
  standardHours: Schema.Number,
  actualHours: Schema.Number,
  /** Standard / actual; null without hours. */
  rate: Schema.NullOr(Schema.Number),
});
export type PlantEfficiency = typeof PlantEfficiency.Type;

/**
 * Invoiced goods (issued and posted invoices less credit notes) from the first of `asOf`'s
 * month, over the setup, run and down hours booked in that time.
 */
export const RevenuePerLabourHour = Schema.Struct({
  from: IsoDate,
  revenue: Schema.Number,
  labourHours: Schema.Number,
  /** Revenue / labour hours; null without hours. */
  value: Schema.NullOr(Schema.Number),
  /** Setup > Company; null until an admin sets one. */
  target: Schema.NullOr(Schema.Number),
});
export type RevenuePerLabourHour = typeof RevenuePerLabourHour.Type;

/** Jobs making goods again since `from` (`redoCosts`): how many, and the material issued to them. */
export const RedoTotals = Schema.Struct({
  from: IsoDate,
  jobs: Schema.Int,
  material: Schema.Number,
});
export type RedoTotals = typeof RedoTotals.Type;

/**
 * The owner's morning numbers (rl-erp's home screen): on-time shipping, downtime, quotes
 * won, plant efficiency and revenue per labour hour against its target. Sections a user may
 * not see are null: on-time shipping needs `despatch.view`, quotes won and revenue
 * `prices.view`, redos `costs.view`.
 */
export const MorningNumbers = Schema.Struct({
  onTime: Schema.NullOr(
    Schema.Struct({
      /** From the Monday of `asOf`'s week. */
      week: OnTimeShipping,
      /** From the first of `asOf`'s month. */
      month: OnTimeShipping,
    }),
  ),
  downtime: WeekDowntime,
  quotesWon: Schema.NullOr(Schema.Struct({ week: QuotesWon, month: QuotesWon })),
  efficiency: PlantEfficiency,
  revenuePerLabourHour: Schema.NullOr(RevenuePerLabourHour),
  redos: Schema.NullOr(Schema.Struct({ week: RedoTotals, month: RedoTotals })),
});
export type MorningNumbers = typeof MorningNumbers.Type;

// ---------------------------------------------------------------------------
// Supplier on-time

/**
 * How suppliers delivered against their due dates. It counts purchase order lines, each once:
 *
 * - A line is received when it is complete: all in, or closed short by staff. It counts on the
 *   day of its last delivery, so a part delivery alone is not "received". Cancelled receipts
 *   don't count, nor does a line closed with nothing received.
 * - It is on time when that day is on or before its due date.
 * - A line past its due date and not all in yet is late, however old; it counts now (in the
 *   month of `asOf`) and is in `overdue`.
 * - A line with no due date can't be on time or late: it is in `received` and in
 *   `avgDaysToDeliver`, and left out of everything else.
 * - Cancelled lines are left out. Outwork lines count like any other: received is when the
 *   work came back.
 */
const supplierDeliveryFields = {
  /** Lines received in the period, those with no due date included. */
  received: Schema.Int,
  /** Lines with a due date: received in the period, or overdue now. What `rate` is out of. */
  judged: Schema.Int,
  onTime: Schema.Int,
  /** Lines past their due date and not all in yet; late, so part of `judged`. */
  overdue: Schema.Int,
  /** On time / judged; null when there is nothing to judge. */
  rate: Schema.NullOr(Schema.Number),
  /** Calendar days late, averaged over the late lines (overdue ones so far); null with none. */
  avgDaysLate: Schema.NullOr(Schema.Number),
  /** Calendar days from the order date to the last delivery; null with nothing received. */
  avgDaysToDeliver: Schema.NullOr(Schema.Number),
} as const;

export const SupplierDeliveries = Schema.Struct(supplierDeliveryFields);
export type SupplierDeliveries = typeof SupplierDeliveries.Type;

export const SupplierDeliveryRecord = Schema.Struct({
  supplierCode: SupplierCode,
  supplierName: Schema.String,
  isOutworker: Schema.Boolean,
  ...supplierDeliveryFields,
});
export type SupplierDeliveryRecord = typeof SupplierDeliveryRecord.Type;

export const SupplierOnTimeInput = Schema.Struct({
  /** "Today" for the figures (the caller's business date). */
  asOf: IsoDate,
  /** Only this supplier's lines. */
  supplierCode: Schema.optionalKey(SupplierCode),
});
export type SupplierOnTimeInput = typeof SupplierOnTimeInput.Type;

export const SupplierOnTime = Schema.Struct({
  /** First day of last month, where the figures start; they run to `asOf`. */
  from: IsoDate,
  /** From the first of `asOf`'s month, with every line overdue now. */
  thisMonth: SupplierDeliveries,
  lastMonth: SupplierDeliveries,
  /** Both months together, by supplier: lowest share on time first, nothing to judge last. */
  suppliers: Schema.Array(SupplierDeliveryRecord),
});
export type SupplierOnTime = typeof SupplierOnTime.Type;

// ---------------------------------------------------------------------------
// Open orders by stage

/** How far an open order has got, first to last. */
export const ORDER_STAGES = orderStages;
export const OrderStage = Schema.Literals(ORDER_STAGES);
export type OrderStage = typeof OrderStage.Type;

export const OrdersByStageInput = Schema.Struct({
  /** Only this customer's orders. */
  customerCode: Schema.optionalKey(AccountCode),
});
export type OrdersByStageInput = typeof OrdersByStageInput.Type;

/**
 * Open sales orders by stage, each order once. One that has shipped anything is
 * `part_shipped`. Otherwise it is where its furthest-behind open line is:
 *
 * - `waiting_materials`: the job's board, or goods bought in or sold from stock, aren't here.
 * - `waiting_production`: the board is here (or the job needs none) and nothing has started.
 * - `in_production`: the job has started, and its stock doesn't cover the line yet.
 * - `ready_to_ship`: stock held for the line, or free, covers what it has left to ship (or its
 *   job is finished and some is in stock). Goods a supplier delivers straight to the customer are
 *   once it has: until then they are `waiting_materials`.
 */
export const OrdersByStage = Schema.Struct({
  /** Open orders in all: the stages add up to it. */
  total: Schema.Int,
  /** Every stage, in order, those with no orders included. */
  stages: Schema.Array(Schema.Struct({ stage: OrderStage, orders: Schema.Int })),
});
export type OrdersByStage = typeof OrdersByStage.Type;

// ---------------------------------------------------------------------------
// Following orders

/**
 * How far one order line has got: the stages of `ORDER_STAGES`, by the same rules, then
 * `shipped` (all of it has left) and `delivered` (the driver recorded it at the door, or its
 * signed proof of delivery is in).
 */
export const LINE_STAGES = [...ORDER_STAGES, "shipped", "delivered"] as const;
export const LineStage = Schema.Literals(LINE_STAGES);
export type LineStage = typeof LineStage.Type;

/** The steps an order line goes through, from the customer's PO to delivery. */
export const TRACKING_STEPS = [
  "po_received",
  "materials",
  "production",
  "ready_to_ship",
  "shipped",
  "delivered",
] as const;
export type TrackingStep = (typeof TRACKING_STEPS)[number];

/** The step a line at `stage` is on: those before it are done. */
export const TRACKING_STEP_OF: Record<LineStage, TrackingStep> = {
  waiting_materials: "materials",
  waiting_production: "production",
  in_production: "production",
  ready_to_ship: "ready_to_ship",
  part_shipped: "shipped",
  shipped: "shipped",
  delivered: "delivered",
};

/** How many days a line stays on "Orders I'm following" once delivered (or shipped, with no delivery recorded). */
export const FOLLOWED_LINE_DAYS = 7;

/** The most lines `listFollowedLines` gives. */
export const MAX_FOLLOWED_LINES = 50;

/** Why a line is on the list: what the signed-in user watches. All false for "My customers". */
export const FollowedThrough = Schema.Struct({
  order: Schema.Boolean,
  /** The line's job, or a job making a component of it. */
  jobNos: Schema.Array(RowId),
  /** The item, by its number. */
  itemNo: Schema.NullOr(Schema.String),
});

export const FollowedLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The line's customer PO, or the order's; "" until the customer sends one. */
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** Its next delivery still owed, else its due date. */
  dueOn: IsoDate,
  /** Due before `asOf`, and not all shipped. */
  late: Schema.Boolean,
  stage: LineStage,
  /** When it last shipped; null before. */
  shippedOn: Schema.NullOr(IsoDate),
  /** When the last of it was delivered; null until all of it is. */
  deliveredOn: Schema.NullOr(IsoDate),
  /**
   * The worst of what drivers recorded for it: short, damaged, came back not delivered (and has
   * not gone since), refused. Null when all is well.
   */
  deliveryProblem: Schema.NullOr(Schema.Literals(["short", "damaged", "not_delivered", "refused"])),
  through: FollowedThrough,
});
export type FollowedLine = typeof FollowedLine.Type;

export const ListFollowedLinesInput = Schema.Struct({
  /** "Today" for late lines and those delivered (the caller's business date). */
  asOf: IsoDate,
  /**
   * `starred`: lines whose order, job or item the signed-in user watches. `my_customers`: every
   * open line of the customers of the rep they are linked to.
   */
  show: Schema.Literals(["starred", "my_customers"]),
  limit: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: MAX_FOLLOWED_LINES }))),
  ),
});
export type ListFollowedLinesInput = typeof ListFollowedLinesInput.Type;

export const FollowedLines = Schema.Struct({
  /** Still to ship first, the earliest due first; then the latest shipped. */
  lines: Schema.Array(FollowedLine),
  /** How many there are in all. */
  total: Schema.Int,
});
export type FollowedLines = typeof FollowedLines.Type;

export class SummaryRpcs extends RpcGroup.make(
  /** The dashboard's daily figures in one call. */
  Rpc.make("dashboardSummary", {
    payload: DashboardSummaryInput,
    success: DashboardSummary,
  }),
  /** The owner's morning numbers, for the dashboard. */
  Rpc.make("morningNumbers", {
    payload: DashboardSummaryInput,
    success: MorningNumbers,
  }),
  /** The deliveries the morning numbers' on-time shipping counts, one by one. */
  Rpc.make("onTimeDeliveries", {
    payload: OnTimeDeliveriesInput,
    success: Schema.Array(OnTimeDelivery),
  }),
  /** How suppliers delivered against their due dates, this month and last. */
  Rpc.make("supplierOnTime", {
    payload: SupplierOnTimeInput,
    success: SupplierOnTime,
  }),
  /** Open sales orders by how far they have got. */
  Rpc.make("ordersByStage", {
    payload: OrdersByStageInput,
    success: OrdersByStage,
  }),
  /**
   * The order lines someone follows, from the customer's PO to delivery. A line leaves
   * `FOLLOWED_LINE_DAYS` after it was delivered.
   */
  Rpc.make("listFollowedLines", {
    payload: ListFollowedLinesInput,
    success: FollowedLines,
  }),
  /** Order intake by month and the state of the open order book. */
  Rpc.make("orderBookSummary", {
    payload: SummaryInput,
    success: OrderBookSummary,
  }),
  /** Invoiced value by month, accounting's queues and the register's counts. */
  Rpc.make("invoiceSummary", {
    payload: InvoiceSummaryInput,
    success: InvoiceRegisterSummary,
  }),
  /**
   * The invoice register in one call: every document dated on or after `from`, plus older
   * ones still to issue or post, newest first. Unlike `listInvoices` it is not paged.
   */
  Rpc.make("invoiceRegister", {
    payload: { from: IsoDate },
    success: Schema.Array(InvoiceSummary),
  }),
).middleware(Authentication) {}
