import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, Code, dateText, IsoDate, RowId, ValidationFailed } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import {
  PurchaseOrderBookLine,
  PurchaseOrderCategory,
  PurchaseOrderLineSort,
  PurchaseOrderType,
} from "./Purchasing.ts";
import { SalesOrderType } from "./SalesOrder.ts";

/**
 * The order book reports: every row the report covers, without paging, for a screen that
 * prints and downloads them as CSV.
 *
 * - `outstandingOrdersReport` serves Outstanding Orders (OrderlineBOX `PCKp050`) and
 *   Outstanding Orders by Customer (`SOPp022`): open sales order lines with quantity left to
 *   despatch, with the customer's name, the part's free finished stock and, when asked, each
 *   job's routing.
 * - `purchaseOrderReport` serves Outstanding P/Orders (`PCKp025`) and P/Orders by Supplier
 *   (`PCKp040`): PO lines over an order or due date range, as the PO order book returns them.
 * - `ordersDueAnalysis` serves Orders Due Analysis (`SOPe016`): every delivery still owed,
 *   placed in a due-date column (late, this week, the next four weeks, later), for a chart and
 *   table of quantity or value due by customer, part or machine.
 */

/** The most rows a report returns; a report this long needs narrower filters. */
export const ORDER_REPORT_LIMIT = 5000;

/** The longest date range a purchase order report covers when it is not outstanding only. */
export const PURCHASE_ORDER_REPORT_MAX_DAYS = 366;

/** How outstanding order lines sort: by due date or by order date. */
export const OutstandingOrderSort = Schema.Literals(["due", "ordered"]);
export type OutstandingOrderSort = typeof OutstandingOrderSort.Type;

export const OutstandingOrdersInput = Schema.Struct({
  /** Due date range, inclusive. */
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Order date range, inclusive. */
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  /** Customer account code range, inclusive (OrderlineBOX `customer` to `customer_to`). */
  customerFrom: Schema.optionalKey(AccountCode),
  customerTo: Schema.optionalKey(AccountCode),
  /** Only lines that have had some despatched (`part_despatched_only`). */
  partDespatchedOnly: Schema.optionalKey(Schema.Boolean),
  /** Return each line's job routing (`print_routing`). */
  includeRouting: Schema.optionalKey(Schema.Boolean),
  /** Default `due`; ties sort by customer, order and line. */
  sortBy: Schema.optionalKey(OutstandingOrderSort),
});
export type OutstandingOrdersInput = typeof OutstandingOrdersInput.Type;

/** One step of a job's routing, as the outstanding orders report prints it. */
export const OutstandingRoutingStep = Schema.Struct({
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: Schema.NullOr(IsoDate),
  bookedQty: Schema.Number,
  complete: Schema.Boolean,
});
export type OutstandingRoutingStep = typeof OutstandingRoutingStep.Type;

/** An open sales order line with quantity still to despatch. */
export const OutstandingOrderLine = Schema.Struct({
  lineId: RowId,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  orderDate: IsoDate,
  dueOn: IsoDate,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The line's customer PO, else the order's. */
  customerPo: Schema.String,
  orderType: SalesOrderType,
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  outstandingQty: Schema.Number,
  /** Selling price per `priceUnitCode`, in the order's currency; `null` for staff without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /**
   * The outstanding quantity's share of the line value, in Canadian dollars at the order's rate;
   * `null` without `prices.view`.
   */
  outstandingValue: Schema.NullOr(Schema.Number),
  /** The part's finished stock not held for a job or kit (stock − allocated), now. */
  freeStock: Schema.Number,
  worksOrderNo: Schema.NullOr(Schema.Int),
  worksOrderStatus: Schema.NullOr(Schema.String),
  /** The job's operations in sequence; empty unless `includeRouting` was asked. */
  routing: Schema.Array(OutstandingRoutingStep),
});
export type OutstandingOrderLine = typeof OutstandingOrderLine.Type;

/** Which date a purchase order report's range and sort apply to. */
export const PurchaseOrderReportInput = Schema.Struct({
  /** `ordered`: the PO's order date (P/Orders by Supplier); `due`: the line's due date. */
  dateBasis: PurchaseOrderLineSort,
  /**
   * Inclusive range on `dateBasis`. Both are required unless `outstandingOnly`, and then at
   * most `PURCHASE_ORDER_REPORT_MAX_DAYS` apart.
   */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  supplierCode: Schema.optionalKey(AccountCode),
  type: Schema.optionalKey(PurchaseOrderType),
  category: Schema.optionalKey(PurchaseOrderCategory),
  /** Only open and part-received lines. Without it, every line but the cancelled ones. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
});
export type PurchaseOrderReportInput = typeof PurchaseOrderReportInput.Type;

// ---------------------------------------------------------------------------------------
// Orders Due Analysis (SOPe016)

/** What the analysis adds up per row: customer, part, or the machine the job is at. */
export const OrdersDueGroupBy = Schema.Literals(["customer", "part", "machine"]);
export type OrdersDueGroupBy = typeof OrdersDueGroupBy.Type;

/** What the analysis measures: quantity or value due (OrderlineBOX `gtype` Q / V). */
export const OrdersDueMeasure = Schema.Literals(["quantity", "value"]);
export type OrdersDueMeasure = typeof OrdersDueMeasure.Type;

export const OrdersDueInput = Schema.Struct({
  /** "Today": deliveries due before it are late. */
  asOf: IsoDate,
  customerCode: Schema.optionalKey(AccountCode),
});
export type OrdersDueInput = typeof OrdersDueInput.Type;

/** A due-date column. `from` is null for the late column, `to` for the last. */
export const OrdersDueBucket = Schema.Struct({
  label: Schema.String,
  from: Schema.NullOr(IsoDate),
  to: Schema.NullOr(IsoDate),
});
export type OrdersDueBucket = typeof OrdersDueBucket.Type;

/**
 * A delivery still owed: an open line's outstanding quantity on its due date, or, for a line
 * called off in instalments, one instalment (as the despatch due list and the dashboard count).
 */
export const OrderDueRow = Schema.Struct({
  lineId: RowId,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The line's customer PO, else the order's; empty with neither. */
  customerPo: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** The instalment's number and reference; null for a line's own outstanding quantity. */
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  dueOn: IsoDate,
  quantity: Schema.Number,
  /**
   * What the quantity is worth at the line's price, in Canadian dollars at the order's rate;
   * `null` without `prices.view`.
   */
  value: Schema.NullOr(Schema.Number),
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** The machine of the job's next step not complete; null with no job or none left. */
  machineCode: Schema.NullOr(Schema.String),
  machineName: Schema.NullOr(Schema.String),
  /** Its column in `buckets`, from 0 (late). */
  bucket: Schema.Int,
});
export type OrderDueRow = typeof OrderDueRow.Type;

export const OrdersDueAnalysis = Schema.Struct({
  asOf: IsoDate,
  buckets: Schema.Array(OrdersDueBucket),
  /** Earliest due first; at most `ORDER_REPORT_LIMIT`. */
  rows: Schema.Array(OrderDueRow),
});
export type OrdersDueAnalysis = typeof OrdersDueAnalysis.Type;

const dayMs = 86_400_000;
const shiftDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10) as IsoDate;
/** The weeks after this one that get a column each before "Later". */
export const ORDERS_DUE_WEEKS = 4;

/**
 * The analysis's due-date columns from `asOf`: late (before it), the rest of this week (to
 * Sunday), each of the next four weeks (Monday to Sunday), and later.
 */
export const ordersDueBuckets = (asOf: IsoDate): ReadonlyArray<OrdersDueBucket> => {
  const sunday = shiftDays(asOf, (7 - new Date(`${asOf}T00:00:00Z`).getUTCDay()) % 7);
  const weeks = Array.from({ length: ORDERS_DUE_WEEKS }, (_, i) => {
    const from = shiftDays(sunday, 1 + i * 7);
    return { label: `Week of ${dateText(from)}`, from, to: shiftDays(from, 6) };
  });
  return [
    { label: "Late", from: null, to: shiftDays(asOf, -1) },
    { label: "This week", from: asOf, to: sunday },
    ...weeks,
    { label: "Later", from: shiftDays(sunday, 1 + ORDERS_DUE_WEEKS * 7), to: null },
  ];
};

/** The column of `buckets` a delivery due on `dueOn` falls in. */
export const ordersDueBucketOf = (buckets: ReadonlyArray<OrdersDueBucket>, dueOn: string) => {
  const index = buckets.findIndex(
    (b) => (b.to === null || dueOn <= b.to) && (b.from === null || dueOn >= b.from),
  );
  return index < 0 ? buckets.length - 1 : index;
};

/** One row of the summary: a customer, part or machine and what is due in each column. */
export interface OrdersDueGroup {
  readonly key: string;
  readonly label: string;
  /** One figure per bucket. */
  readonly due: ReadonlyArray<number>;
  readonly total: number;
}

/**
 * The analysis's summary (OrderlineBOX's "Sales Orders Due Analysis - Summary"): quantity or
 * value due per column for each customer, part or machine, the largest total first. Rows
 * with no value (staff without `prices.view`) count as 0. Deliveries with no machine group
 * under "No machine".
 */
export const summariseOrdersDue = (
  analysis: Pick<OrdersDueAnalysis, "buckets" | "rows">,
  groupBy: OrdersDueGroupBy,
  measure: OrdersDueMeasure,
): ReadonlyArray<OrdersDueGroup> => {
  const groups = new Map<string, { key: string; label: string; due: Array<number> }>();
  for (const row of analysis.rows) {
    const [key, label] =
      groupBy === "customer"
        ? [row.customerCode, `${row.customerCode} ${row.customerName}`]
        : groupBy === "part"
          ? [row.partNo, `${row.partNo} ${row.description}`.trim()]
          : row.machineCode === null
            ? ["", "No machine"]
            : [row.machineCode, `${row.machineCode} ${row.machineName ?? ""}`.trim()];
    const group = groups.get(key) ?? {
      key,
      label,
      due: analysis.buckets.map(() => 0),
    };
    const figure = measure === "quantity" ? row.quantity : (row.value ?? 0);
    group.due[row.bucket] = (group.due[row.bucket] ?? 0) + figure;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((g) => {
      const due = g.due.map((v) => Math.round(v * 100) / 100);
      return { ...g, due, total: Math.round(due.reduce((a, b) => a + b, 0) * 100) / 100 };
    })
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
};

export class OrderReportRpcs extends RpcGroup.make(
  Rpc.make("outstandingOrdersReport", {
    payload: OutstandingOrdersInput,
    success: Schema.Array(OutstandingOrderLine),
    error: ValidationFailed,
  }),
  Rpc.make("purchaseOrderReport", {
    payload: PurchaseOrderReportInput,
    success: Schema.Array(PurchaseOrderBookLine),
    error: ValidationFailed,
  }),
  Rpc.make("ordersDueAnalysis", {
    payload: OrdersDueInput,
    success: OrdersDueAnalysis,
  }),
).middleware(Authentication) {}
