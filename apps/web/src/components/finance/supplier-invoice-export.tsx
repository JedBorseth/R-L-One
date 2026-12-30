import { useAtomSet } from "@effect/atom-react";
import type { PurchaseInvoiceExportRow } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { DownloadIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";
import { describeExit } from "@/lib/errors";
import { formatInteger, todayIso } from "@/lib/format";
import {
  exportPurchaseInvoiceLinesLookup,
  type PurchaseInvoicesFilter,
  purchaseInvoicesPayload,
} from "@/rpc/supplier-invoices";

/**
 * Supplier invoices as a CSV file for accounting, one row per line with its invoice's values,
 * the counterpart of the sales invoice export (`invoice-export.ts`). A credit note counts below
 * zero. A plain file: RL One sends nothing to QuickBooks (docs/finance.md).
 */
const COLUMNS: ReadonlyArray<CsvColumn<PurchaseInvoiceExportRow>> = [
  { header: "Invoice No", value: (r) => r.invoiceNo },
  { header: "Type", value: (r) => (r.type === "credit_note" ? "Credit Note" : "Invoice") },
  { header: "Status", value: (r) => r.status },
  { header: "Supplier", value: (r) => r.supplierCode },
  { header: "Supplier Name", value: (r) => r.supplierName },
  { header: "Invoice Date", value: (r) => r.invoiceDate },
  { header: "Due Date", value: (r) => r.dueDate },
  { header: "Posting Date", value: (r) => r.postedOn },
  { header: "Posting Ref", value: (r) => r.postingRef },
  { header: "Internal Ref", value: (r) => r.internalRef },
  { header: "Currency", value: (r) => r.currencyCode },
  { header: "Exchange Rate", value: (r) => r.exchangeRate },
  { header: "Line", value: (r) => r.lineNo },
  { header: "Charge", value: (r) => (r.isCharge ? "Y" : "N") },
  { header: "GRN", value: (r) => r.grnNo },
  { header: "Received", value: (r) => r.receivedOn },
  { header: "Advice No", value: (r) => r.supplierAdviceNo },
  { header: "PO", value: (r) => r.poNo },
  { header: "Job", value: (r) => r.jobNo },
  { header: "PO Line", value: (r) => r.poLineNo },
  { header: "Product", value: (r) => r.partNo },
  { header: "Description", value: (r) => r.description },
  { header: "Expense Account", value: (r) => r.nominal },
  { header: "Quantity", value: (r) => (r.isCharge ? null : r.quantity) },
  { header: "Unit", value: (r) => r.unitCode },
  { header: "PO Value", value: (r) => (r.isCharge ? null : r.receiptValue) },
  { header: "Invoiced Value", value: (r) => r.value },
  { header: "Invoice Total", value: (r) => r.invoiceTotal },
  { header: "Tax Codes", value: (r) => r.taxCodes },
  { header: "Invoice Tax", value: (r) => r.invoiceTax },
  { header: "Invoice Payable", value: (r) => r.invoicePayable },
  { header: "Notes", value: (r) => r.notes },
];

export const supplierInvoiceExportCsv = (rows: ReadonlyArray<PurchaseInvoiceExportRow>) =>
  csvOf(COLUMNS, rows);

export const downloadSupplierInvoiceLines = (
  filename: string,
  rows: ReadonlyArray<PurchaseInvoiceExportRow>,
) => downloadCsv(filename, supplierInvoiceExportCsv(rows));

/** "Export CSV" on Supplier invoices: every line of the invoices the filters match. */
export function ExportSupplierInvoicesButton({
  filter,
}: {
  readonly filter: PurchaseInvoicesFilter;
}) {
  const run = useAtomSet(exportPurchaseInvoiceLinesLookup, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    const exit = await run({ payload: purchaseInvoicesPayload(filter) });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      toast.error("Couldn't export the invoices", { description: describeExit(exit) });
      return;
    }
    if (exit.value.length === 0) {
      toast.info("No supplier invoices match, so there is nothing to export");
      return;
    }
    downloadSupplierInvoiceLines(`supplier-invoice-lines-${todayIso()}.csv`, exit.value);
    toast.success(`${formatInteger(exit.value.length)} supplier invoice lines exported`);
  };
  return (
    <Button variant="outline" disabled={busy} onClick={() => void download()}>
      {busy ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
      Export CSV
    </Button>
  );
}
