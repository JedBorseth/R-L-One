import type { DespatchDetail } from "@rl-one/domain";
import { ReceiptTextIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { InvoiceLink } from "@/components/links";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { cancelDespatchAtom, despatchKey } from "@/rpc/despatch";
import { invoiceKey, invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey } from "@/rpc/orders";
import { stockKey } from "@/rpc/stock";
import { Notice } from "./notice";
import { signedOnScreen } from "./proof-of-delivery";

/**
 * A despatch can be cancelled while its invoice is still pending: the stock goes back on the
 * pallets it came from, the order lines reopen for what is left to ship, and the pending
 * invoice is voided with it. Once the invoice is issued the despatch stands, and a credit
 * note on the invoice corrects it (the server refuses the cancel).
 */
export const canCancelDespatch = (d: DespatchDetail) =>
  d.status === "confirmed" && (d.invoiceStatus === null || d.invoiceStatus === "pending");

export function CancelDespatchDialog({
  despatch: d,
  open,
  onOpenChange,
}: {
  readonly despatch: DespatchDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const cancel = useSave(
    cancelDespatchAtom,
    [
      despatchKey,
      stockKey,
      salesOrdersKey,
      invoicesKey,
      ...(d.invoiceNo === null ? [] : [invoiceKey(d.invoiceNo)]),
    ],
    stockErrors,
  );
  const { busy } = cancel;
  const [reason, setReason] = useState("");
  const allowed = canCancelDespatch(d);
  const pallets = new Set(d.lines.flatMap((l) => l.pallets.map((p) => p.palletId))).size;

  const close = () => {
    if (busy) return;
    setReason("");
    cancel.refuse(null);
    onOpenChange(false);
  };

  const confirm = async () => {
    const trimmed = reason.trim();
    if (trimmed === "") return cancel.refuse("Say why the shipment is being cancelled.");
    if (!(await cancel.run({ despatchNo: d.despatchNo, reason: trimmed }))) return;
    toast.success(`BOL ${d.despatchNo} cancelled`, {
      description: d.invoiceNo === null ? undefined : `Invoice ${d.invoiceNo} was voided with it.`,
    });
    setReason("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md" dirty={reason.trim() !== ""}>
        <DialogHead title={<>Cancel BOL {d.despatchNo}?</>}>
          {allowed
            ? "Use this when the goods did not go, or went on the wrong note. It cannot be undone."
            : "This shipment can no longer be cancelled."}
        </DialogHead>

        <div className="bg-muted/40 flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
          <Code>{d.despatchNo}</Code>
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{d.customerName}</span>
          <span className="tabular">{formatNumber(d.totalQuantity)}</span>
        </div>

        {allowed ? (
          <>
            {d.delivery !== null && (
              <Notice role="alert">
                <p>
                  <span className="font-medium">
                    {d.delivery.outcome === "refused"
                      ? "The customer refused this shipment."
                      : `${d.delivery.receiverName || "The customer"} ${signedOnScreen(d) ? "signed for" : "received"} this shipment.`}
                  </span>{" "}
                  If the goods did go and some came back, record a return instead.
                </p>
              </Notice>
            )}
            <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
              <li>
                The stock goes back on {pallets === 1 ? "the pallet" : `the ${pallets} pallets`} it
                came from.
              </li>
              <li>The order lines reopen for whatever is left to ship.</li>
              {d.invoiceNo !== null && (
                <li>
                  Invoice {d.invoiceNo}, not issued yet, is voided with it, and any one-off order
                  charges go back on the order for the next shipment.
                </li>
              )}
            </ul>
            <Labelled id="cancel-despatch-reason" label="Reason">
              <Textarea
                id="cancel-despatch-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Truck did not turn up"
                rows={2}
              />
            </Labelled>
          </>
        ) : (
          <Notice icon={ReceiptTextIcon}>
            <p>
              {d.status === "cancelled" ? (
                "It is already cancelled."
              ) : (
                <>
                  Invoice {d.invoiceNo !== null && <InvoiceLink invoiceNo={d.invoiceNo} />} has been{" "}
                  {d.invoiceStatus}, so the shipment stands. Raise a credit note on the invoice to
                  correct it.
                </>
              )}
            </p>
          </Notice>
        )}

        <Refusal message={cancel.error} />

        <DialogButtons
          onCancel={close}
          locked={busy}
          cancel={allowed ? "Keep shipment" : "Back"}
          save={allowed ? "Cancel BOL" : undefined}
          destructive
          busy={busy}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}
