import type { InvoiceExportRow } from "@rl-one/domain";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";

/**
 * PCKs013 Export Invoice Details as a CSV file: one row per invoice line with its header's
 * values. Credit notes count negative. Accounting imports or keys it; what QuickBooks should
 * receive is still open (go-live questionnaire A3, A4), so this is a plain file. After the
 * invoice's tax total comes one column per tax the file's invoices were charged ("Invoice
 * GST", "Invoice PST"), split as the printed invoice splits it. Each line names the income
 * account it is charged to (Setup > Codes), which accounting keys it to in QuickBooks.
 */
const COLUMNS: ReadonlyArray<CsvColumn<InvoiceExportRow>> = [
  { header: "Invoice No", value: (r) => r.invoiceNo },
  { header: "Type", value: (r) => (r.type === "credit_note" ? "Credit Note" : "Invoice") },
  { header: "Status", value: (r) => r.status },
  { header: "Invoice Date", value: (r) => r.invoiceDate },
  { header: "Terms", value: (r) => r.paymentTerms },
  { header: "Due Date", value: (r) => r.dueOn },
  { header: "Posting Date", value: (r) => r.postedOn },
  { header: "Posting Ref", value: (r) => r.postingRef },
  {
    header: "Period",
    value: (r) =>
      r.periodYearNo === null || r.periodNo === null
        ? ""
        : `${String(r.periodNo).padStart(2, "0")}/${r.periodYearNo}`,
  },
  { header: "Customer", value: (r) => r.customerCode },
  { header: "Customer Name", value: (r) => r.customerName },
  { header: "Currency", value: (r) => r.currencyCode },
  { header: "Exchange Rate", value: (r) => r.exchangeRate },
  { header: "BOL", value: (r) => r.despatchNo },
  { header: "Credits Invoice", value: (r) => r.creditedInvoiceNo },
  {
    header: "On Account",
    value: (r) => (r.type === "credit_note" ? (r.onAccount ? "Y" : "N") : ""),
  },
  { header: "Old Invoice No", value: (r) => r.oldInvoiceNo },
  { header: "Narrative", value: (r) => r.narrative },
  { header: "Line", value: (r) => r.lineNo },
  { header: "Order No", value: (r) => r.orderNo },
  { header: "Customer Order", value: (r) => r.customerPo },
  { header: "Product", value: (r) => r.partNo },
  { header: "Description", value: (r) => r.description },
  { header: "Charge", value: (r) => (r.isCharge ? "Y" : "N") },
  { header: "Tax Only", value: (r) => (r.taxCredit ? "Y" : "N") },
  { header: "Income Account", value: (r) => r.incomeAccount },
  { header: "Income Account Name", value: (r) => r.incomeAccountName },
  { header: "Quantity", value: (r) => r.quantity },
  { header: "Price", value: (r) => r.price },
  { header: "Per", value: (r) => r.priceUnitCode },
  { header: "Goods Value", value: (r) => r.goodsValue },
  { header: "Tax Code", value: (r) => r.taxCode },
  { header: "Tax Rate %", value: (r) => r.taxRatePct },
  { header: "Tax Value", value: (r) => r.taxValue },
  { header: "Cost Price", value: (r) => r.costPrice },
  { header: "Cost Account", value: (r) => r.costAccount },
  { header: "Invoice Goods", value: (r) => r.invoiceGoods },
  { header: "Invoice Tax", value: (r) => r.invoiceTax },
  { header: "Invoice Total", value: (r) => r.invoiceTotal },
];

/** Taxes in the order accounting reads them; any other name follows, alphabetically. */
const TAX_ORDER = ["GST", "HST", "PST", "QST"];
const taxRank = (name: string) => {
  const i = TAX_ORDER.indexOf(name);
  return i === -1 ? TAX_ORDER.length : i;
};

const columnsFor = (rows: ReadonlyArray<InvoiceExportRow>) => {
  const names = [...new Set(rows.flatMap((r) => r.invoiceTaxes.map((t) => t.name)))].sort(
    (a, b) => taxRank(a) - taxRank(b) || a.localeCompare(b),
  );
  const taxColumns = names.map((name) => ({
    header: `Invoice ${name}`,
    value: (r: InvoiceExportRow) =>
      r.invoiceTaxes.find((t) => t.name === name)?.taxValue ?? (r.invoiceTax === null ? null : 0),
  }));
  const at = COLUMNS.findIndex(({ header }) => header === "Invoice Tax") + 1;
  return [...COLUMNS.slice(0, at), ...taxColumns, ...COLUMNS.slice(at)];
};

export const downloadInvoiceExport = (filename: string, rows: ReadonlyArray<InvoiceExportRow>) =>
  downloadCsv(filename, csvOf(columnsFor(rows), rows));
