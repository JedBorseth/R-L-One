import { useAtomSet } from "@effect/atom-react";
import type { PurchaseInvoice, PurchaseInvoiceExportRow } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { DownloadIcon, Loader2Icon, RefreshCwIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { type CsvColumn, cents, csvOf, downloadCsv } from "@/lib/csv";
import { describeExit } from "@/lib/errors";
import { dateTime, formatInteger, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { purchasingKey } from "@/rpc/purchasing";
import {
  exportPurchaseInvoiceLinesLookup,
  markPurchaseInvoicesExportedAtom,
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
  { header: "Counted On", value: (r) => r.accountingDate },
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
  { header: "PO Value", value: (r) => (r.isCharge ? null : cents(r.receiptValue)) },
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

/**
 * "Export CSV" on Supplier invoices: every line of the invoices the filters match. Whoever may
 * post them is asked whether the file is for accounting, as Invoice export asks.
 */
export function ExportSupplierInvoicesButton({
  filter,
}: {
  readonly filter: PurchaseInvoicesFilter;
}) {
  const id = useId();
  const run = useAtomSet(exportPurchaseInvoiceLinesLookup, { mode: "promiseExit" });
  const mark = useAtomSet(markPurchaseInvoicesExportedAtom, { mode: "promiseExit" });
  const mayNote = useAccess().canCall("markPurchaseInvoicesExported");
  const [open, setOpen] = useState(false);
  const [given, setGiven] = useState(true);
  const [busy, setBusy] = useState(false);

  /** As Invoice export does: noted first and read again, so no change falls in between. */
  const linesFor = async (note: boolean) => {
    const found = await run({ payload: purchaseInvoicesPayload(filter) });
    if (Exit.isFailure(found)) return { error: describeExit(found) };
    if (!note || found.value.length === 0) return { rows: found.value, toCorrect: 0 };
    const ids = [...new Set(found.value.map((row) => row.invoiceId))];
    const noted = await mark({ payload: { ids }, reactivityKeys: [purchasingKey] });
    if (Exit.isFailure(noted)) return { error: describeExit(noted) };
    const again = await run({ payload: { ids } });
    if (Exit.isFailure(again)) return { error: describeExit(again) };
    return {
      rows: again.value,
      toCorrect: noted.value.filter((invoice) => invoice.changedSinceExport).length,
    };
  };
  const download = async (note: boolean) => {
    setBusy(true);
    const result = await linesFor(note);
    setBusy(false);
    if ("error" in result) {
      toast.error("Couldn't export the invoices", { description: result.error });
      return;
    }
    const { rows, toCorrect } = result;
    if (rows.length === 0) {
      toast.info("No supplier invoices match, so there is nothing to export");
      return;
    }
    downloadSupplierInvoiceLines(`supplier-invoice-lines-${todayIso()}.csv`, rows);
    toast.success(
      `${formatInteger(rows.length)} supplier invoice lines exported`,
      toCorrect === 0
        ? {}
        : {
            description: `${toCorrect === 1 ? "One invoice" : `${formatInteger(toCorrect)} invoices`} changed since an earlier file: tick Changed since export to list what to correct in QuickBooks.`,
          },
    );
    setOpen(false);
  };
  const icon = busy ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />;
  if (!mayNote) {
    return (
      <Button variant="outline" disabled={busy} onClick={() => void download(false)}>
        {icon}
        Export CSV
      </Button>
    );
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <DownloadIcon />
        Export CSV
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Export supplier invoices</DialogTitle>
            <DialogDescription>
              A CSV file of every line of the supplier invoices the filters match.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id={id}
              checked={given}
              onCheckedChange={(next) => setGiven(next === true)}
              className="mt-0.5"
            />
            <Label htmlFor={id} className="grid gap-0.5 font-normal">
              <span>Note these as given to accounting</span>
              <span className="text-muted-foreground text-xs">
                One changed afterwards then shows under Changed since export, to correct in
                QuickBooks. Untick for a file only you will read.
              </span>
            </Label>
          </div>
          <DialogFooter>
            <Button disabled={busy} onClick={() => void download(given)}>
              {icon}
              Download CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** On a supplier invoice that changed after accounting had it: QuickBooks has its old values. */
export function SupplierInvoiceChangedNote({ invoice }: { readonly invoice: PurchaseInvoice }) {
  const mark = useAtomSet(markPurchaseInvoicesExportedAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const [busy, setBusy] = useState(false);
  if (!invoice.changedSinceExport || invoice.exportedAt === null) return null;
  const corrected = async () => {
    setBusy(true);
    const exit = await mark({
      payload: { ids: [invoice.id], corrected: true },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${invoice.invoiceNo} noted as corrected in QuickBooks`);
    } else toast.error(describeExit(exit));
  };
  return (
    <div
      role="note"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-lg px-3 py-2.5 text-sm"
    >
      <RefreshCwIcon className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        Changed after accounting was given it on {endOn(dateTime(invoice.exportedAt))} If it is in
        QuickBooks, correct it there.
      </p>
      {canCall("markPurchaseInvoicesExported") && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void corrected()}>
          {busy && <Loader2Icon className="animate-spin" />}
          Corrected in QuickBooks
        </Button>
      )}
    </div>
  );
}
