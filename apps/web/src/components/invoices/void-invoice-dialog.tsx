import type { InvoiceSummary } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ClosedDocumentNote } from "@/components/finance/closed-date";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyIn } from "@/lib/format";
import { useSave } from "@/lib/use-save";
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
  const { invoiceNo } = invoice;
  const save = useSave(
    voidInvoiceMutation,
    [invoicesKey, invoiceKey(invoiceNo), amendmentsKey(invoiceNo), customerReturnsKey],
    stockErrors,
  );
  const [reason, setReason] = useState("");
  const label = typeMeta[invoice.type].label.toLowerCase();

  const close = () => {
    if (save.busy) return;
    setReason("");
    save.refuse(null);
    onOpenChange(false);
  };

  const confirm = async () => {
    const trimmed = reason.trim();
    if (trimmed === "") return save.refuse(`Say why the ${label} is being voided.`);
    if (!(await save.run({ invoiceNo, reason: trimmed }))) return;
    toast.success(`${typeMeta[invoice.type].label} ${invoiceNo} voided`);
    setReason("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHead
          title={
            <>
              Void {label} {invoiceNo}?
            </>
          }
        >
          It keeps its number but no longer counts towards sales or what the customer owes, and it
          never goes to accounting.
          {invoice.status === "issued" &&
            " The customer already has the issued copy, so tell them it no longer stands. Goods it put back into stock come out again."}{" "}
          Voiding cannot be undone.
        </DialogHead>

        <div className="bg-muted/40 flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
          <Code>{invoiceNo}</Code>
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

        <Labelled id="void-reason" label="Reason">
          <Textarea
            id="void-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Raised against the wrong customer"
            rows={2}
          />
        </Labelled>

        <Refusal message={save.error} />

        <DialogButtons
          onCancel={close}
          locked={save.busy}
          save={<>Void {label}</>}
          destructive
          busy={save.busy}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}
