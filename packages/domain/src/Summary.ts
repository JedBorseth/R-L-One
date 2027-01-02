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
 * What the overview screens show, worked out by the database instead of in the browser over every
 * row.
 */

export const MonthKey = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/));

/** Ending with the month of `asOf`. */
const SummaryMonths = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 }));

export const SummaryInput = Schema.Struct({
  /** The caller's business date. */
  asOf: IsoDate,
  months: SummaryMonths,
});
export type SummaryInput = typeof SummaryInput.Type;

export const OrderMonth = Schema.Struct({
  month: MonthKey,
  /** Dated in the month up to `asOf`, cancelled ones left out, as in `OrdersTaken`. */
  orders: Schema.Int,
  /** Of the month's orders that are not cancelled. */
  intakeValue: Schema.Number,
});
export type OrderMonth = typeof OrderMonth.Type;

/** With a line past its due date. */
export const LateOrder = Schema.Struct({
  orderNo: Schema.Int,
  customerPo: Schema.String,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** Of an open line (one with call-offs: its next unshipped one). */
  nextDueOn: IsoDate,
  outstandingValue: Schema.Number,
});

export const OrderBookSummary = Schema.Struct({
  /** Oldest month first, ending with the month of `asOf`. */
  months: Schema.Array(OrderMonth),
  /** Last month's orders up to the same day of the month as `asOf`. */
  lastMonthToDate: Schema.optionalKey(Schema.Int),
  open: Schema.Struct({
    count: Schema.Int,
    /** Still to despatch on open lines. */
    outstandingValue: Schema.Number,
    customers: Schema.Int,
  }),
  /** By their earliest open line, most overdue first. */
  late: Schema.Struct({ count: Schema.Int, oldest: Schema.Array(LateOrder) }),
  /** Their earliest open line is due from `asOf` to seven days on. */
  dueThisWeek: Schema.Int,
  /**
   * Open lines with quantity due before `asOf` and not shipped, and its value. Call-offs count on
   * their own dates.
   */
  overdueLines: Schema.Struct({ count: Schema.Int, value: Schema.Number }),
});
export type OrderBookSummary = typeof OrderBookSummary.Type;

export const LateJob = Schema.Struct({
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: IsoDate,
  status: WorksOrderStatus,
  flagIds: Schema.optionalKey(FlagIds),
});

/** With quantity left to despatch, past its due date. */
export const LateOrderLine = Schema.Struct({
  orderNo: Schema.Int,
  /** The line's, or the order's. */
  customerPo: Schema.String,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  partNo: Schema.String,
  /** The line's due date, or its next unshipped call-off's. */
  dueOn: IsoDate,
  /** Of a blanket line, only the overdue call-offs. */
  outstandingQty: Schema.Number,
  outstandingValue: Schema.Number,
  flagIds: Schema.optionalKey(FlagIds),
});

/** Dated in the period, cancelled ones left out. */
export const OrdersTaken = Schema.Struct({
  from: IsoDate,
  count: Schema.Int,
  value: Schema.Number,
});

export const DashboardSummaryInput = Schema.Struct({
  /** The caller's business date. */
  asOf: IsoDate,
});
export type DashboardSummaryInput = typeof DashboardSummaryInput.Type;

/** Jobs, and order lines. */
export const DASHBOARD_LATE_LISTED = 5;

/** From `asOf`. */
export const DASHBOARD_LOAD_DAYS = 14;

/** The figures people check every day (go-live questionnaire R3, "late job, total orders"). */
export const DashboardSummary = Schema.Struct({
  /** Open and in progress, due before `asOf`, the most overdue first. */
  lateJobs: Schema.Struct({ count: Schema.Int, oldest: Schema.Array(LateJob) }),
  /** Open, with quantity left to despatch, due before `asOf`, oldest first. */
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
    value: Schema.Number,
  }),
  jobs: Schema.Struct({
    inProgress: Schema.Int,
    open: Schema.Int,
    /** Outstanding, per day from `asOf`, by planned date (else due date). */
    load: Schema.Array(Schema.Struct({ day: IsoDate, jobs: Schema.Int })),
  }),
});
export type DashboardSummary = typeof DashboardSummary.Type;

export const InvoiceMonth = Schema.Struct({
  month: MonthKey,
  /** Goods value of invoices and manual invoices, void ones left out. */
  invoiced: Schema.Number,
  /** As a positive number, void ones left out. */
  credited: Schema.Number,
});
export type InvoiceMonth = typeof InvoiceMonth.Type;

/** Documents waiting on accounting. `total` has tax, credits negative. */
export const InvoiceQueue = Schema.Struct({
  count: Schema.Int,
  total: Schema.Number,
  /** By invoice date. */
  oldestDays: Schema.NullOr(Schema.Int),
});

export const InvoiceTypeMonth = Schema.Struct({
  type: InvoiceType,
  count: Schema.Int,
  goods: Schema.Number,
  tax: Schema.Number,
});

export const CustomerSales = Schema.Struct({
  customerCode: AccountCode,
  customerName: Schema.String,
  /** Invoiced goods less credit notes over the summary's months. */
  netGoods: Schema.Number,
});

export const InvoiceSummaryInput = Schema.Struct({
  ...SummaryInput.fields,
  /** 0 for none. */
  topCustomers: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 })),
});
export type InvoiceSummaryInput = typeof InvoiceSummaryInput.Type;

export const InvoiceRegisterSummary = Schema.Struct({
  /**
   * Oldest first, ending with the month of `asOf`, up to that day: a document dated ahead counts
   * once its day comes. Only issued and posted documents count, here and in every figure but the
   * two queues.
   */
  months: Schema.Array(InvoiceMonth),
  /** Of last month up to the same day of the month as `asOf`. */
  lastMonthToDate: Schema.Number,
  toIssue: InvoiceQueue,
  awaitingPosting: InvoiceQueue,
  /** Tax of credit notes positive. */
  thisMonthByType: Schema.Array(InvoiceTypeMonth),
  /** Highest first, those above zero only. */
  topCustomers: Schema.Array(CustomerSales),
});
export type InvoiceRegisterSummary = typeof InvoiceRegisterSummary.Type;

/**
 * A delivery is an order line, or one instalment of a line called off, counted once in the period
 * of its latest despatch. It is on time when that despatch was on or before its due date. One past
 * its due date with some still to ship is late, however old, and counts in every period that runs
 * to `asOf` (the rule of `DashboardSummary.lateLines`): otherwise a late line would count against
 * us only once it went.
 */
export const OnTimeShipping = Schema.Struct({
  /** It runs to `asOf`. */
  from: IsoDate,
  /** Shipped in the period and not still owing goods that are late. */
  delivered: Schema.Int,
  onTime: Schema.Int,
  /** Late now with some still to ship. */
  overdue: Schema.Int,
  /** Of `overdue`, due before the period. */
  carriedOver: Schema.optionalKey(Schema.Int),
  /** On time / (delivered + overdue) (`onTimeRate`). */
  rate: Schema.NullOr(Schema.Number),
});

/**
 * Whether on-time shipping has a share for the days from `from`: not while the first is still to
 * come, when only what is late now counts and it would read as 0%. No first day: long started.
 */
export const onTimeStarted = (from: string | undefined, today: string = businessDate()) =>
  from === undefined || from <= today;

/** Late before the days from `from` began, and still with some to ship. */
export const carriedOver = (
  delivery: { readonly result: OnTimeResult; readonly dueOn: string },
  from: string,
) => delivery.result === "not_shipped" && delivery.dueOn < from;

/**
 * Null when the days from `from` have not started, or nothing of their own counts yet. Lines
 * carried over count against them, but alone they say nothing of these days: a new month would open
 * at 0%.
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
 * The deliveries `OnTimeShipping` counts for these days, both included, up to today at most. Of
 * days that haven't started, those late now with some still to ship.
 */
export const OnTimeDeliveriesInput = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  customerCode: Schema.optionalKey(AccountCode),
});
export type OnTimeDeliveriesInput = typeof OnTimeDeliveriesInput.Type;

/**
 * `late` arrived after its due date or is still on its way past it, `not_delivered` was refused or
 * brought back, and `not_shipped` is late with some still to ship (`OnTimeShipping.overdue`).
 */
export const OnTimeResult = Schema.Literals(["on_time", "late", "not_delivered", "not_shipped"]);
export type OnTimeResult = typeof OnTimeResult.Type;

/** An order line, or one instalment of it. */
export const OnTimeDelivery = Schema.Struct({
  salesOrderLineId: RowId,
  /** Null for a line with no schedule. */
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  orderNo: RowId,
  lineNo: RowId,
  customerPo: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  /** First promised; of one not all shipped, the day it is due now. */
  dueOn: IsoDate,
  /** Null on one not all shipped, as is its BOL. */
  shippedOn: Schema.NullOr(IsoDate),
  despatchNo: Schema.NullOr(RowId),
  /** When the last of it arrived. */
  deliveredOn: Schema.NullOr(IsoDate),
  /** 0 once all shipped. */
  toShip: Schema.Number,
  result: OnTimeResult,
  /** Negative when early; null when it was not delivered. */
  daysLate: Schema.NullOr(Schema.Int),
  /** `notOnTimeText`, of the BOL that decided it; null when on time, or not all shipped. */
  why: Schema.optionalKey(Schema.NullOr(NotOnTimeWhy)),
});
export type OnTimeDelivery = typeof OnTimeDelivery.Type;

export const DowntimeShare = Schema.Struct({
  /** Null for hours booked without a reason. */
  code: Schema.NullOr(Schema.String),
  description: Schema.String,
  hours: Schema.Number,
});

/** From the Monday of `asOf`'s week to `asOf`. */
export const WeekDowntime = Schema.Struct({
  from: IsoDate,
  hours: Schema.Number,
  stops: Schema.Int,
  /** With the most down hours. */
  topReason: Schema.NullOr(DowntimeShare),
  /** With the most down hours. */
  worstMachine: Schema.NullOr(DowntimeShare),
});
export type WeekDowntime = typeof WeekDowntime.Type;

/** Marked won in the period. */
export const QuotesWon = Schema.Struct({
  from: IsoDate,
  count: Schema.Int,
  /** Each quote's largest quantity break, as the quote pipeline values it. */
  value: Schema.Number,
});

/**
 * Standard hours against hours booked in the last seven days: the Production efficiency report's
 * total for the same dates (`efficiencyOf`). Steps with no run speed, or no hours booked, are left
 * out.
 */
export const PlantEfficiency = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
  operations: Schema.Int,
  standardHours: Schema.Number,
  actualHours: Schema.Number,
  /** Standard / actual. */
  rate: Schema.NullOr(Schema.Number),
});

/**
 * Issued and posted invoices less credit notes from the first of `asOf`'s month, over the setup,
 * run and down hours booked in that time.
 */
export const RevenuePerLabourHour = Schema.Struct({
  from: IsoDate,
  revenue: Schema.Number,
  labourHours: Schema.Number,
  /** Per hour. */
  value: Schema.NullOr(Schema.Number),
  /** Setup > Company; null until an admin sets one. */
  target: Schema.NullOr(Schema.Number),
});

/** Jobs making goods again (`redoCosts`), and the material issued to them. */
export const RedoTotals = Schema.Struct({
  from: IsoDate,
  jobs: Schema.Int,
  material: Schema.Number,
});

/**
 * Sections a user may not see are null: on-time shipping needs `despatch.view`, quotes won and
 * revenue `prices.view`, redos `costs.view`.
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

/**
 * How suppliers delivered against their due dates. Each purchase order line counts once:
 *
 * - It is received when complete (all in, or closed short by staff), on the day of its last
 *   delivery. Cancelled receipts don't count, nor does a line closed with nothing received.
 * - It is on time when that day is on or before its due date. One past its due date and not all
 *   in yet is late, however old, and counts in the month of `asOf`.
 * - With no due date it is only in `received` and `avgDaysToDeliver`.
 * - Cancelled lines are left out. Outwork counts like any other, received when it came back.
 */
const supplierDeliveryFields = {
  /** Those with no due date included. */
  received: Schema.Int,
  /** With a due date: received in the period, or overdue now. */
  judged: Schema.Int,
  onTime: Schema.Int,
  /** Past their due date and not all in yet; part of `judged`. */
  overdue: Schema.Int,
  /** On time / judged. */
  rate: Schema.NullOr(Schema.Number),
  /** Calendar days, over the late lines (overdue ones so far). */
  avgDaysLate: Schema.NullOr(Schema.Number),
  /** Calendar days from the order date to the last delivery. */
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

export const SupplierOnTimeInput = Schema.Struct({
  /** The caller's business date. */
  asOf: IsoDate,
  supplierCode: Schema.optionalKey(SupplierCode),
});
export type SupplierOnTimeInput = typeof SupplierOnTimeInput.Type;

export const SupplierOnTime = Schema.Struct({
  /** First day of last month; the figures run to `asOf`. */
  from: IsoDate,
  /** With every line overdue now. */
  thisMonth: SupplierDeliveries,
  lastMonth: SupplierDeliveries,
  /** Both months together: lowest share on time first, nothing to judge last. */
  suppliers: Schema.Array(SupplierDeliveryRecord),
});
export type SupplierOnTime = typeof SupplierOnTime.Type;

/** First to last. */
export const ORDER_STAGES = orderStages;
export const OrderStage = Schema.Literals(ORDER_STAGES);
export type OrderStage = typeof OrderStage.Type;

export const OrdersByStageInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
});
export type OrdersByStageInput = typeof OrdersByStageInput.Type;

/**
 * Open sales orders by stage, each once. One that has shipped anything is `part_shipped`;
 * otherwise it is where its furthest-behind open line is:
 *
 * - `waiting_materials`: the job's board, or goods bought in or sold from stock, aren't here.
 *   Goods a supplier delivers straight to the customer stay here until they have gone.
 * - `waiting_production`: the board is here (or none is needed) and nothing has started.
 * - `in_production`: the job has started, and its stock doesn't cover the line yet.
 * - `ready_to_ship`: stock held for the line, or free, covers what it has left to ship (or its
 *   job is finished and some is in stock).
 */
export const OrdersByStage = Schema.Struct({
  /** The stages add up to it. */
  total: Schema.Int,
  /** In order, those with no orders included. */
  stages: Schema.Array(Schema.Struct({ stage: OrderStage, orders: Schema.Int })),
});
export type OrdersByStage = typeof OrdersByStage.Type;

/**
 * The stages of `ORDER_STAGES`, then `shipped` (all of it has left) and `delivered` (the driver
 * recorded it at the door, or its signed proof of delivery is in).
 */
export const LINE_STAGES = [...ORDER_STAGES, "shipped", "delivered"] as const;
export const LineStage = Schema.Literals(LINE_STAGES);
export type LineStage = typeof LineStage.Type;

/** From the customer's PO to delivery. */
export const TRACKING_STEPS = [
  "po_received",
  "materials",
  "production",
  "ready_to_ship",
  "shipped",
  "delivered",
] as const;
export type TrackingStep = (typeof TRACKING_STEPS)[number];

/** The steps before it are done. */
export const TRACKING_STEP_OF: Record<LineStage, TrackingStep> = {
  waiting_materials: "materials",
  waiting_production: "production",
  in_production: "production",
  ready_to_ship: "ready_to_ship",
  part_shipped: "shipped",
  shipped: "shipped",
  delivered: "delivered",
};

/** Since delivered, or shipped with no delivery recorded. */
export const FOLLOWED_LINE_DAYS = 7;

export const MAX_FOLLOWED_LINES = 50;

/** What the signed-in user watches. All false for "My customers". */
export const FollowedThrough = Schema.Struct({
  order: Schema.Boolean,
  /** Its own, or one making a component of it. */
  jobNos: Schema.Array(RowId),
  itemNo: Schema.NullOr(Schema.String),
});

export const FollowedLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The line's, or the order's; "" until the customer sends one. */
  customerPo: Schema.String,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** Of its next delivery still owed, else of the line. */
  dueOn: IsoDate,
  /** And not all shipped. */
  late: Schema.Boolean,
  stage: LineStage,
  /** When it last shipped. */
  shippedOn: Schema.NullOr(IsoDate),
  /** Null until all of it is. */
  deliveredOn: Schema.NullOr(IsoDate),
  /**
   * The worst of what drivers recorded for it; null when all is well. `not_delivered` came back and
   * has not gone since.
   */
  deliveryProblem: Schema.NullOr(Schema.Literals(["short", "damaged", "not_delivered", "refused"])),
  through: FollowedThrough,
});
export type FollowedLine = typeof FollowedLine.Type;

export const ListFollowedLinesInput = Schema.Struct({
  /** The caller's business date. */
  asOf: IsoDate,
  /**
   * `starred`: the signed-in user watches the order, job or item. `my_customers`: every open line
   * of the customers of the rep they are linked to.
   */
  show: Schema.Literals(["starred", "my_customers"]),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_FOLLOWED_LINES })),
  ),
});
export type ListFollowedLinesInput = typeof ListFollowedLinesInput.Type;

export class SummaryRpcs extends RpcGroup.make(
  Rpc.make("dashboardSummary", {
    payload: DashboardSummaryInput,
    success: DashboardSummary,
  }),
  Rpc.make("morningNumbers", {
    payload: DashboardSummaryInput,
    success: MorningNumbers,
  }),
  /** Those the morning numbers' on-time shipping counts. */
  Rpc.make("onTimeDeliveries", {
    payload: OnTimeDeliveriesInput,
    success: Schema.Array(OnTimeDelivery),
  }),
  /** This month and last. */
  Rpc.make("supplierOnTime", {
    payload: SupplierOnTimeInput,
    success: SupplierOnTime,
  }),
  Rpc.make("ordersByStage", {
    payload: OrdersByStageInput,
    success: OrdersByStage,
  }),
  /** A line leaves `FOLLOWED_LINE_DAYS` after it was delivered. */
  Rpc.make("listFollowedLines", {
    payload: ListFollowedLinesInput,
    success: Schema.Struct({
      /** Still to ship first, soonest due first; then the latest shipped. */
      lines: Schema.Array(FollowedLine),
      total: Schema.Int,
    }),
  }),
  Rpc.make("orderBookSummary", {
    payload: SummaryInput,
    success: OrderBookSummary,
  }),
  /** Accounting's queues as well. */
  Rpc.make("invoiceSummary", {
    payload: InvoiceSummaryInput,
    success: InvoiceRegisterSummary,
  }),
  /** Dated on or after `from`, plus older ones still to issue or post, newest first. Not paged. */
  Rpc.make("invoiceRegister", {
    payload: { from: IsoDate },
    success: Schema.Array(InvoiceSummary),
  }),
).middleware(Authentication) {}
