import {
  breaksByQuantity,
  businessDate,
  type CustomerSummary,
  type InvoiceSummary,
  inchesOf16ths,
  itemNumber,
  type PriceIncrease,
  type QuoteSummary,
  type SalesOrderSummary,
  type SpecSummary,
  type StockCategory,
  type WorksOrderSummary,
} from "@rl-one/domain";
import { taxProblemOptions } from "@/components/customers/customer-meta";
import { signedValue } from "@/components/invoices/invoice-meta";
import { orderStageLabel } from "@/components/orders/order-stage";
import { orderStatusText } from "@/components/orders/order-status";
import {
  NO_PRICE,
  poCategoryLabels,
  poSendStateLabels,
  poTypeLabels,
} from "@/components/purchasing/po-meta";
import { nothingPriced, type PoRow } from "@/components/purchasing/po-table";
import { statusText } from "@/components/status-badge";
import { categoryLabels, levelLabels, type StockLevel } from "@/components/stock/model";
import { boardSize } from "@/components/stock/part-no";
import { type CsvColumn, cents, yesNo } from "@/lib/csv";
import { dateTimeForCsv, label } from "@/lib/format";

/*
 * The columns each staff list's Export CSV button writes (`ExportCsvButton`): every field the
 * list holds, hidden columns included. Values come from the rows the server sent, so what a
 * user can't see (prices, costs) is already blank.
 */

/**
 * A list's columns with the rep's name after their code: rows carry the code alone, and the names
 * are in Setup > Codes (`useRepNames`).
 */
export const withRepNames = <T extends { readonly repCode: string | null }>(
  columns: ReadonlyArray<CsvColumn<T>>,
  names: ReadonlyMap<string, string>,
): ReadonlyArray<CsvColumn<T>> =>
  columns.flatMap((c) =>
    c.header === "Rep"
      ? [
          { ...c, header: "Rep code" },
          { header: "Rep", value: (row: T) => names.get(row.repCode ?? "") ?? row.repCode },
        ]
      : [c],
  );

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
  { header: "Credit limit", value: (c) => cents(c.creditLimit) },
  { header: "Cash account", value: (c) => yesNo(c.cashAccount) },
  { header: "Payment terms", value: (c) => c.paymentTerms },
  { header: "Currency", value: (c) => c.currencyCode },
  { header: "Tax code", value: (c) => c.taxCode },
  {
    header: "Tax to check",
    value: (c) => taxProblemOptions.find((o) => o.value === c.taxProblem)?.label ?? "",
  },
  { header: "Tax number", value: (c) => c.taxNumber },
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
  { header: "On order (C$)", value: (s) => cents(s.onOrder) },
];

export const salesOrderCsvColumns: ReadonlyArray<CsvColumn<SalesOrderSummary>> = [
  { header: "Order", value: (o) => o.orderNo },
  { header: "Customer code", value: (o) => o.customerCode },
  { header: "Customer", value: (o) => o.customerName },
  { header: "Rep", value: (o) => o.repCode },
  { header: "Order date", value: (o) => o.orderDate },
  { header: "Customer PO", value: (o) => o.customerPo },
  { header: "Status", value: orderStatusText },
  { header: "Production", value: (o) => (o.stage ? orderStageLabel[o.stage] : null) },
  { header: "Lines", value: (o) => o.lineCount },
  { header: "Order value", value: (o) => cents(o.orderValue) },
  { header: "Outstanding value", value: (o) => cents(o.outstandingValue) },
  { header: "Next due", value: (o) => o.nextDueOn },
  { header: "Acknowledgement", value: (o) => words(o.acknowledgement) },
  { header: "Typed prices", value: (o) => o.typedPriceLines },
  { header: "Price hold", value: (o) => (o.priceHeld ? "Yes" : "") },
  {
    header: "Waiting for payment",
    value: (o) => (o.partPaid ? "Part paid" : o.prepaymentDue ? "Yes" : ""),
  },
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
      {
        header: `Margin % ${i + 1}`,
        // 100% is a price with no cost behind it: there is no margin to give.
        value: (q: QuoteSummary) => {
          const margin = price(q, i)?.marginPct ?? null;
          return margin !== null && margin >= 100 ? null : margin;
        },
      },
      { header: `Total ${i + 1}`, value: (q: QuoteSummary) => cents(price(q, i)?.total ?? null) },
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
  { header: "Top total", value: (q) => cents(q.topTotal) },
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
  readonly part: { readonly deckle16ths: number | null; readonly chop16ths: number | null };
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
  { header: "Size", value: (r) => boardSize(r.partNo, r.part.deckle16ths, r.part.chop16ths) },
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
  { header: "Value", value: (r) => cents(r.value) },
  { header: "Level", value: (r) => levelLabels[r.level] },
];

export const specCsvColumns: ReadonlyArray<CsvColumn<SpecSummary>> = [
  { header: "Item", value: (s) => itemNumber(s.specNo, s.versionNo) },
  { header: "Customer code", value: (s) => s.customerCode },
  { header: "Customer", value: (s) => s.customerName },
  { header: "Customer ref", value: (s) => s.customerRef },
  { header: "Alternate ref", value: (s) => s.altRef },
  { header: "Description", value: (s) => s.description },
  { header: "Status", value: (s) => statusText(s.status, "spec") },
  { header: "Style", value: (s) => s.styleNo },
  { header: "Length", value: (s) => inchesOf16ths(s.length16ths) },
  { header: "Width", value: (s) => inchesOf16ths(s.width16ths) },
  { header: "Depth", value: (s) => inchesOf16ths(s.depth16ths) },
  { header: "Grade", value: (s) => s.grade },
  { header: "Flute", value: (s) => s.fluteCode },
  { header: "Stock", value: (s) => s.stock },
  { header: "Potential a year", value: (s) => cents(s.potentialValue) },
  { header: "Archived", value: (s) => yesNo(s.archived) },
  { header: "Created", value: (s) => businessDate(s.createdAt) },
];

export const purchaseOrderCsvColumns: ReadonlyArray<CsvColumn<PoRow>> = [
  { header: "PO", value: (p) => p.poNo },
  { header: "Supplier code", value: (p) => p.supplierCode },
  { header: "Supplier", value: (p) => p.supplierName },
  { header: "Type", value: (p) => poTypeLabels[p.type] },
  { header: "Category", value: (p) => poCategoryLabels[p.category] },
  { header: "Status", value: (p) => label(p.status) },
  { header: "Order date", value: (p) => p.orderDate },
  { header: "Next expected", value: (p) => p.nextDue },
  { header: "Sent", value: (p) => p.sendState && poSendStateLabels[p.sendState] },
  { header: "Last sent", value: (p) => p.lastSentAt && dateTimeForCsv(p.lastSentAt) },
  { header: "Lines", value: (p) => p.lineCount },
  { header: "Open lines", value: (p) => p.openLines },
  { header: "Overdue lines", value: (p) => p.overdueLines },
  { header: "Follow-ups", value: (p) => p.openFollowUps },
  { header: "Value", value: (p) => (nothingPriced(p) ? NO_PRICE : cents(p.totalValue)) },
  {
    header: "Still to come",
    value: (p) =>
      p.outstandingValue === 0 && p.outstandingNoPrice > 0 ? NO_PRICE : cents(p.outstandingValue),
  },
  { header: "Lines with no price", value: (p) => p.noPriceLines },
  { header: "Currency", value: (p) => p.currencyCode },
];

export const invoiceCsvColumns: ReadonlyArray<CsvColumn<InvoiceSummary>> = [
  { header: "Number", value: (i) => i.invoiceNo },
  { header: "Type", value: (i) => words(i.type) },
  { header: "Status", value: (i) => statusText(i.status, "invoice") },
  { header: "Customer code", value: (i) => i.customerCode },
  { header: "Customer", value: (i) => i.customerName },
  { header: "Invoice date", value: (i) => i.invoiceDate },
  { header: "BOL", value: (i) => i.despatchNo },
  { header: "Sales order", value: (i) => i.salesOrderNo },
  { header: "Credits invoice", value: (i) => i.creditedInvoiceNo },
  { header: "On account", value: (i) => (i.onAccount ? "Yes" : "") },
  { header: "Old invoice no.", value: (i) => i.oldInvoiceNo },
  { header: "Customer PO", value: (i) => i.customerPo },
  { header: "Items", value: (i) => i.itemCount },
  { header: "Goods and charges", value: (i) => cents(signedValue(i, i.goodsTotal)) },
  { header: "Charges", value: (i) => cents(signedValue(i, i.chargesTotal)) },
  { header: "Tax", value: (i) => cents(signedValue(i, i.taxTotal)) },
  { header: "Total", value: (i) => cents(signedValue(i, i.total)) },
  { header: "Currency", value: (i) => i.currencyCode },
  { header: "Exchange rate", value: (i) => i.exchangeRate },
  { header: "Issued", value: (i) => i.issuedAt && dateTimeForCsv(i.issuedAt) },
  { header: "Posted", value: (i) => i.postedAt && dateTimeForCsv(i.postedAt) },
  { header: "Posting ref", value: (i) => i.postingRef },
  { header: "Corrected since export", value: (i) => (i.changedSinceExport ? "Yes" : "") },
  { header: "Email", value: (i) => i.customerEmail },
];

/** The price increases list's rows (built on the screen from each increase). */
interface PriceIncreaseListRow {
  readonly kind: string;
  readonly name: string;
  readonly covers: string;
  readonly effectiveDate: string;
  readonly defaultPct: number;
  readonly status: string;
  readonly increase: PriceIncrease;
}

export const priceIncreaseCsvColumns: ReadonlyArray<CsvColumn<PriceIncreaseListRow>> = [
  { header: "Kind", value: (i) => i.kind },
  { header: "Name", value: (i) => i.name },
  { header: "Covers", value: (i) => i.covers },
  { header: "Effective", value: (i) => i.effectiveDate },
  { header: "Increase %", value: (i) => i.defaultPct },
  { header: "Status", value: (i) => i.status },
  {
    header: "Approved",
    value: ({ increase: i }) => i.appliedAt && dateTimeForCsv(i.appliedAt),
  },
  { header: "Approved by", value: (i) => i.increase.appliedBy },
  { header: "Notes", value: (i) => i.increase.notes },
];

export const jobCsvColumns: ReadonlyArray<CsvColumn<WorksOrderSummary>> = [
  { header: "Job", value: (j) => j.woNo },
  { header: "Order", value: (j) => j.orderNo ?? j.kitOrderNo },
  { header: "Line", value: (j) => j.lineNo },
  { header: "Kit job", value: (j) => j.kitWoNo },
  { header: "Customer code", value: (j) => j.customerCode },
  { header: "Customer", value: (j) => j.customerName },
  { header: "Customer PO", value: (j) => j.customerPo },
  {
    header: "Item",
    value: (j) => (j.specNo === null ? j.partNo : itemNumber(j.specNo, j.versionNo)),
  },
  { header: "Description", value: (j) => j.description },
  { header: "Customer ref", value: (j) => j.customerRef },
  { header: "Status", value: (j) => statusText(j.status, "job") },
  { header: "Order shipped", value: (j) => (j.shippedInFull ? "Yes" : null) },
  { header: "On hold", value: (j) => (j.hold ? j.hold.reason || "Yes" : null) },
  { header: "CAD ready", value: (j) => j.cadReady?.readyOn ?? null },
  { header: "Quantity", value: (j) => j.quantity },
  { header: "Made", value: (j) => j.madeQty },
  { header: "Booked to stock", value: (j) => j.bookedToStockQty },
  { header: "Due", value: (j) => j.dueOn },
  { header: "Planned", value: (j) => j.plannedOn },
  {
    header: "Current machine",
    value: (j) => (j.nextMachineCode === "outwork" ? "Outwork" : j.nextMachineCode),
  },
  {
    header: "Job sheet printed",
    value: (j) => j.jobSheetPrintedAt && dateTimeForCsv(j.jobSheetPrintedAt),
  },
  { header: "Completed", value: (j) => j.completedAt && dateTimeForCsv(j.completedAt) },
];
