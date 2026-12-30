import type { InvoiceExportRow } from "@rl-one/domain";
import { type CsvValue, downloadCsv, toCsv } from "@/lib/csv";

/**
 * PCKs013 Export Invoice Details as a CSV file: one row per invoice line with its header's
 * values. Credit notes count negative. Accounting imports or keys it; what QuickBooks should
 * receive is still open (go-live questionnaire A3, A4), so this is a plain file. After the
 * invoice's tax total comes one column per tax the file's invoices were charged ("Invoice
 * GST", "Invoice PST"), split as the printed invoice splits it. Each line names the income
 * account it is charged to (Setup > Codes), which accounting keys it to in QuickBooks.
 */
const COLUMNS: ReadonlyArray<readonly [string, (r: InvoiceExportRow) => CsvValue]> = [
  ["Invoice No", (r) => r.invoiceNo],
  ["Type", (r) => (r.type === "credit_note" ? "Credit Note" : "Invoice")],
  ["Status", (r) => r.status],
  ["Invoice Date", (r) => r.invoiceDate],
  ["Terms", (r) => r.paymentTerms],
  ["Due Date", (r) => r.dueOn],
  ["Posting Date", (r) => r.postedOn],
  ["Posting Ref", (r) => r.postingRef],
  [
    "Period",
    (r) =>
      r.periodYearNo === null || r.periodNo === null
        ? ""
        : `${String(r.periodNo).padStart(2, "0")}/${r.periodYearNo}`,
  ],
  ["Customer", (r) => r.customerCode],
  ["Customer Name", (r) => r.customerName],
  ["Currency", (r) => r.currencyCode],
  ["Exchange Rate", (r) => r.exchangeRate],
  ["BOL", (r) => r.despatchNo],
  ["Credits Invoice", (r) => r.creditedInvoiceNo],
  ["On Account", (r) => (r.type === "credit_note" ? (r.onAccount ? "Y" : "N") : "")],
  ["Old Invoice No", (r) => r.oldInvoiceNo],
  ["Narrative", (r) => r.narrative],
  ["Line", (r) => r.lineNo],
  ["Order No", (r) => r.orderNo],
  ["Customer Order", (r) => r.customerPo],
  ["Product", (r) => r.partNo],
  ["Description", (r) => r.description],
  ["Charge", (r) => (r.isCharge ? "Y" : "N")],
  ["Tax Only", (r) => (r.taxCredit ? "Y" : "N")],
  ["Income Account", (r) => r.incomeAccount],
  ["Income Account Name", (r) => r.incomeAccountName],
  ["Quantity", (r) => r.quantity],
  ["Price", (r) => r.price],
  ["Per", (r) => r.priceUnitCode],
  ["Goods Value", (r) => r.goodsValue],
  ["Tax Code", (r) => r.taxCode],
  ["Tax Rate %", (r) => r.taxRatePct],
  ["Tax Value", (r) => r.taxValue],
  ["Cost Price", (r) => r.costPrice],
  ["Cost Account", (r) => r.costAccount],
  ["Invoice Goods", (r) => r.invoiceGoods],
  ["Invoice Tax", (r) => r.invoiceTax],
  ["Invoice Total", (r) => r.invoiceTotal],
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
  const taxColumns = names.map(
    (name) =>
      [
        `Invoice ${name}`,
        (r: InvoiceExportRow): CsvValue =>
          r.invoiceTaxes.find((t) => t.name === name)?.taxValue ??
          (r.invoiceTax === null ? null : 0),
      ] as const,
  );
  const at = COLUMNS.findIndex(([header]) => header === "Invoice Tax") + 1;
  return [...COLUMNS.slice(0, at), ...taxColumns, ...COLUMNS.slice(at)];
};

export const invoiceExportCsv = (rows: ReadonlyArray<InvoiceExportRow>) => {
  const columns = columnsFor(rows);
  return toCsv(
    columns.map(([header]) => header),
    rows.map((row) => columns.map(([, value]) => value(row))),
  );
};

export const downloadInvoiceExport = (filename: string, rows: ReadonlyArray<InvoiceExportRow>) =>
  downloadCsv(filename, invoiceExportCsv(rows));
