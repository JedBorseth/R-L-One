import {
  breaksByQuantity,
  businessDate,
  type CustomerSummary,
  type QuoteSummary,
  type SalesOrderSummary,
  type StockCategory,
} from "@rl-one/domain";
import { orderStageLabel } from "@/components/orders/order-stage";
import { categoryLabels, levelLabels, type StockLevel } from "@/components/stock/model";
import { type CsvColumn, yesNo } from "@/lib/csv";
import { label } from "@/lib/format";

/*
 * The columns each staff list's Export CSV button writes (`ExportCsvButton`): every field the
 * list holds, hidden columns included. Values come from the rows the server sent, so what a
 * user can't see (prices, costs) is already blank.
 */

/** "On stop" for `on_stop`; empty for none. */
const words = (value: string | null | undefined) => (value ? label(value) : "");

export const customerCsvColumns: ReadonlyArray<CsvColumn<CustomerSummary>> = [
  { header: "Code", value: (c) => c.code },
  { header: "Name", value: (c) => c.name },
  { header: "Type", value: (c) => words(c.accountType) },
  { header: "Stage", value: (c) => words(c.pipelineStage) },
  { header: "Rep", value: (c) => c.repCode },
  { header: "Last contact", value: (c) => c.lastContactOn },
  { header: "Next follow-up", value: (c) => c.nextFollowUpOn },
  { header: "Credit", value: (c) => words(c.creditStatus) },
  { header: "Cash account", value: (c) => yesNo(c.cashAccount) },
  { header: "Phone", value: (c) => c.phone },
  { header: "Address", value: (c) => c.addressLines.join(", ") },
  { header: "City", value: (c) => c.city },
  { header: "Province", value: (c) => c.region },
  { header: "Postcode", value: (c) => c.postcode },
  { header: "Country", value: (c) => c.country },
  { header: "Status", value: (c) => (c.inactive ? "Inactive" : "Active") },
  { header: "Added", value: (c) => businessDate(c.createdAt) },
];

/** The supplier list's rows (built on the screen from suppliers, POs and the order book). */
interface SupplierListRow {
  readonly code: string;
  readonly name: string;
  readonly kind: string;
  readonly phone: string;
  readonly email: string;
  readonly currencyCode: string;
  readonly status: string;
  readonly postcode: string;
  readonly openPos: number;
  readonly onOrder: number | null;
}

export const supplierCsvColumns: ReadonlyArray<CsvColumn<SupplierListRow>> = [
  { header: "Code", value: (s) => s.code },
  { header: "Name", value: (s) => s.name },
  { header: "Kind", value: (s) => s.kind },
  { header: "Phone", value: (s) => s.phone },
  { header: "Email", value: (s) => s.email },
  { header: "Currency", value: (s) => s.currencyCode },
  { header: "Status", value: (s) => s.status },
  { header: "Postcode", value: (s) => s.postcode },
  { header: "Open POs", value: (s) => s.openPos },
  { header: "On order (C$)", value: (s) => s.onOrder },
];

export const salesOrderCsvColumns: ReadonlyArray<CsvColumn<SalesOrderSummary>> = [
  { header: "Order", value: (o) => o.orderNo },
  { header: "Customer code", value: (o) => o.customerCode },
  { header: "Customer", value: (o) => o.customerName },
  { header: "Rep", value: (o) => o.repCode },
  { header: "Order date", value: (o) => o.orderDate },
  { header: "Customer PO", value: (o) => o.customerPo },
  { header: "Status", value: (o) => words(o.status) },
  { header: "Production", value: (o) => (o.stage ? orderStageLabel[o.stage] : null) },
  { header: "Lines", value: (o) => o.lineCount },
  { header: "Order value", value: (o) => o.orderValue },
  { header: "Outstanding value", value: (o) => o.outstandingValue },
  { header: "Next due", value: (o) => o.nextDueOn },
  { header: "Acknowledgement", value: (o) => words(o.acknowledgement) },
  { header: "Typed prices", value: (o) => o.typedPriceLines },
  { header: "Price hold", value: (o) => (o.priceHeld ? "Yes" : "") },
  { header: "Entered", value: (o) => businessDate(o.createdAt) },
];

/**
 * A quote a line, with every price it has beside it from the smallest quantity up: Qty 1, Unit
 * price 1, Margin % 1 and Total 1 are the ones the list shows. There are as many sets as the
 * quote with the most prices needs.
 */
export const quoteCsvColumns = (
  quotes: ReadonlyArray<QuoteSummary>,
): ReadonlyArray<CsvColumn<QuoteSummary>> => {
  const most = quotes.reduce((n, q) => Math.max(n, q.breaks.length), 0);
  const price = (q: QuoteSummary, i: number) => breaksByQuantity(q.breaks)[i];
  return [
    ...quoteDetailColumns,
    ...Array.from({ length: most }, (_, i) => [
      { header: `Qty ${i + 1}`, value: (q: QuoteSummary) => price(q, i)?.quantity ?? null },
      { header: `Unit price ${i + 1}`, value: (q: QuoteSummary) => price(q, i)?.unitPrice ?? null },
      { header: `Margin % ${i + 1}`, value: (q: QuoteSummary) => price(q, i)?.marginPct ?? null },
      { header: `Total ${i + 1}`, value: (q: QuoteSummary) => price(q, i)?.total ?? null },
    ]).flat(),
  ];
};

const quoteDetailColumns: ReadonlyArray<CsvColumn<QuoteSummary>> = [
  { header: "Quote", value: (q) => q.reference },
  { header: "Version", value: (q) => q.versionNo },
  { header: "Customer code", value: (q) => q.customerCode },
  { header: "Customer", value: (q) => q.customerName },
  { header: "Rep", value: (q) => q.repCode },
  { header: "Title", value: (q) => q.title },
  { header: "Customer ref", value: (q) => q.yourRef },
  { header: "Description", value: (q) => q.description },
  { header: "Quote date", value: (q) => q.quoteDate },
  { header: "Valid until", value: (q) => q.validUntil },
  { header: "Status", value: (q) => words(q.status) },
  { header: "Approval", value: (q) => words(q.approvalStatus) },
  { header: "Quantities", value: (q) => q.breaks.map((b) => b.quantity).join(" / ") },
  { header: "Top total", value: (q) => q.topTotal },
  { header: "Lowest margin %", value: (q) => q.minMarginPct },
  { header: "Win rating %", value: (q) => q.winRatingPct },
  { header: "Lost reason", value: (q) => q.lostReason ?? q.lostReasonCode },
  { header: "Item", value: (q) => q.specNo },
  { header: "Sales order", value: (q) => q.salesOrderNo },
  { header: "Replaced by", value: (q) => q.replacedBy },
  { header: "Created by", value: (q) => q.createdByName },
  { header: "Created", value: (q) => businessDate(q.createdAt) },
];

/** The stock list's rows (`StockRow`, components/stock/model.ts). */
interface StockListRow {
  readonly partNo: string;
  readonly description: string;
  readonly category: StockCategory;
  readonly grade: string | null;
  readonly customerCode: string;
  readonly customerName: string | null;
  readonly physical: number;
  readonly allocated: number;
  readonly free: number;
  readonly onOrder: number;
  readonly minStock: number;
  readonly unitValue: number | null;
  readonly value: number | null;
  readonly level: StockLevel;
}

export const stockCsvColumns: ReadonlyArray<CsvColumn<StockListRow>> = [
  { header: "Part", value: (r) => r.partNo },
  { header: "Description", value: (r) => r.description },
  { header: "Type", value: (r) => categoryLabels[r.category] },
  { header: "Grade or unit", value: (r) => r.grade },
  { header: "Customer code", value: (r) => r.customerCode },
  { header: "Customer", value: (r) => r.customerName },
  { header: "Physical", value: (r) => r.physical },
  { header: "Allocated", value: (r) => r.allocated },
  { header: "Free", value: (r) => r.free },
  { header: "On order", value: (r) => r.onOrder },
  { header: "Minimum", value: (r) => r.minStock },
  { header: "Unit value", value: (r) => r.unitValue },
  { header: "Value", value: (r) => r.value },
  { header: "Level", value: (r) => levelLabels[r.level] },
];
