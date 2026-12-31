import { useAtomSet } from "@effect/atom-react";
import type { InvoiceSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { ClosedDocumentNote } from "@/components/finance/closed-date";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyIn } from "@/lib/format";
import { customerReturnsKey } from "@/rpc/customer-returns";
import { amendmentsKey } from "@/rpc/finance";
import { invoiceKey, invoicesKey, voidInvoiceMutation } from "@/rpc/invoices";
import { typeMeta } from "./invoice-meta";

/**
 * Asks before voiding a pending manual invoice, or a credit note not posted yet, and takes the reason,
 * which is kept on the document. A void document keeps its number and counts for nothing.
 */
export function VoidInvoiceDialog({
  invoice,
  open,
  onOpenChange,
}: {
  readonly invoice: InvoiceSummary;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const voidInvoice = useAtomSet(voidInvoiceMutation, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = typeMeta[invoice.type].label.toLowerCase();

  const close = () => {
    if (busy) return;
    setReason("");
    setError(null);
    onOpenChange(false);
  };

  const confirm = async () => {
    const trimmed = reason.trim();
    if (trimmed === "") {
      setError(`Say why the ${label} is being voided.`);
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await voidInvoice({
      payload: { invoiceNo: invoice.invoiceNo, reason: trimmed },
      reactivityKeys: [
        invoicesKey,
        invoiceKey(invoice.invoiceNo),
        amendmentsKey(invoice.invoiceNo),
        customerReturnsKey,
      ],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${typeMeta[invoice.type].label} ${invoice.invoiceNo} voided`);
      setReason("");
      onOpenChange(false);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Void {label} {invoice.invoiceNo}?
          </DialogTitle>
          <DialogDescription>
            It keeps its number but no longer counts towards sales or what the customer owes, and it
            never goes to accounting.
            {invoice.status === "issued" &&
              " The customer already has the issued copy, so tell them it no longer stands. Goods it put back into stock come out again."}{" "}
            Voiding cannot be undone.
          </DialogDescription>
        </DialogHeader>

        <div className="bg-muted/40 flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
          <Code>{invoice.invoiceNo}</Code>
          <span className="text-muted-foreground min-w-0 flex-1 truncate">
            {invoice.customerName}
          </span>
          <span className="tabular">{formatMoneyIn(invoice.total, invoice)}</span>
        </div>

        {invoice.status === "issued" && (
          <ClosedDocumentNote date={invoice.invoiceDate}>
            Bill the amount back on a manual invoice instead of voiding it.
          </ClosedDocumentNote>
        )}

        <div className="grid gap-2">
          <Label htmlFor="void-reason">Reason</Label>
          <Textarea
            id="void-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Raised against the wrong customer"
            rows={2}
          />
        </div>

        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-md px-3 py-2 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Void {label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
