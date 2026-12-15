import type { InvoiceExportRow } from "@rl-one/domain";
import { type CsvValue, downloadCsv, toCsv } from "@/lib/csv";

/**
 * PCKs013 Export Invoice Details as a CSV file: one row per invoice line with its header's
 * values. Credit notes count negative. Accounting imports or keys it; what QuickBooks should
 * receive is still open (go-live questionnaire A3, A4), so this is a plain file.
 */
const COLUMNS: ReadonlyArray<readonly [string, (r: InvoiceExportRow) => CsvValue]> = [
  ["Invoice No", (r) => r.invoiceNo],
  ["Type", (r) => (r.type === "credit_note" ? "Credit Note" : "Invoice")],
  ["Status", (r) => r.status],
  ["Invoice Date", (r) => r.invoiceDate],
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
  ["BOL", (r) => r.despatchNo],
  ["Credits Invoice", (r) => r.creditedInvoiceNo],
  ["Narrative", (r) => r.narrative],
  ["Line", (r) => r.lineNo],
  ["Order No", (r) => r.orderNo],
  ["Customer Order", (r) => r.customerPo],
  ["Product", (r) => r.partNo],
  ["Description", (r) => r.description],
  ["Charge", (r) => (r.isCharge ? "Y" : "N")],
  ["Quantity", (r) => r.quantity],
  ["Price", (r) => r.price],
  ["Per", (r) => r.priceUnitCode],
  ["Goods Value", (r) => r.goodsValue],
  ["Tax Code", (r) => r.taxCode],
  ["Tax Rate %", (r) => r.taxRatePct],
  ["Tax Value", (r) => r.taxValue],
  ["Cost Price", (r) => r.costPrice],
  ["Invoice Goods", (r) => r.invoiceGoods],
  ["Invoice Tax", (r) => r.invoiceTax],
  ["Invoice Total", (r) => r.invoiceTotal],
];

export const invoiceExportCsv = (rows: ReadonlyArray<InvoiceExportRow>) =>
  toCsv(
    COLUMNS.map(([header]) => header),
    rows.map((row) => COLUMNS.map(([, value]) => value(row))),
  );

export const downloadInvoiceExport = (filename: string, rows: ReadonlyArray<InvoiceExportRow>) =>
  downloadCsv(filename, invoiceExportCsv(rows));
