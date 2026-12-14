import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, IsoDate } from "./Common.ts";
import { InvoiceSummary, InvoiceType } from "./Invoice.ts";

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
  /** Orders dated in the month, cancelled ones included. */
  orders: Schema.Int,
  /** Value of the month's orders that are not cancelled (order intake). */
  intakeValue: Schema.Number,
});
export type OrderMonth = typeof OrderMonth.Type;

/** An open order with a line past its due date. */
export const LateOrder = Schema.Struct({
  orderNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** Earliest due date of an open line. */
  nextDueOn: IsoDate,
  outstandingValue: Schema.Number,
});
export type LateOrder = typeof LateOrder.Type;

export const OrderBookSummary = Schema.Struct({
  /** Oldest month first, ending with the month of `asOf`. */
  months: Schema.Array(OrderMonth),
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
  /** Open lines with quantity left to despatch, due before `asOf`. */
  overdueLines: Schema.Struct({ count: Schema.Int, value: Schema.Number }),
});
export type OrderBookSummary = typeof OrderBookSummary.Type;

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
  /** Oldest month first, ending with the month of `asOf`. Void documents never count. */
  months: Schema.Array(InvoiceMonth),
  /** Net goods of last month up to the same day of the month as `asOf`. */
  lastMonthToDate: Schema.Number,
  toIssue: InvoiceQueue,
  awaitingPosting: InvoiceQueue,
  /** The month of `asOf` by document type (void excluded); tax of credit notes positive. */
  thisMonthByType: Schema.Array(InvoiceTypeMonth),
  /** Highest net goods first, customers with net sales above zero only. */
  topCustomers: Schema.Array(CustomerSales),
});
export type InvoiceRegisterSummary = typeof InvoiceRegisterSummary.Type;

export class SummaryRpcs extends RpcGroup.make(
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
