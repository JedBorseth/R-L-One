import { useAtomSet } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon, ReceiptTextIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { InvoiceLink } from "@/components/links";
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
import { formatNumber } from "@/lib/format";
import { cancelDespatchAtom, despatchKey } from "@/rpc/despatch";
import { invoiceKey, invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey } from "@/rpc/orders";
import { stockKey } from "@/rpc/stock";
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
  const cancel = useAtomSet(cancelDespatchAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowed = canCancelDespatch(d);
  const pallets = new Set(d.lines.flatMap((l) => l.pallets.map((p) => p.palletId))).size;

  const close = () => {
    if (busy) return;
    setReason("");
    setError(null);
    onOpenChange(false);
  };

  const confirm = async () => {
    const trimmed = reason.trim();
    if (trimmed === "") {
      setError("Say why the shipment is being cancelled.");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await cancel({
      payload: { despatchNo: d.despatchNo, reason: trimmed },
      reactivityKeys: [
        despatchKey,
        stockKey,
        salesOrdersKey,
        invoicesKey,
        ...(d.invoiceNo === null ? [] : [invoiceKey(d.invoiceNo)]),
      ],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`BOL ${d.despatchNo} cancelled`, {
        description:
          d.invoiceNo === null ? undefined : `Invoice ${d.invoiceNo} was voided with it.`,
      });
      setReason("");
      onOpenChange(false);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-md" dirty={reason.trim() !== ""}>
        <DialogHeader>
          <DialogTitle>Cancel BOL {d.despatchNo}?</DialogTitle>
          <DialogDescription>
            {allowed
              ? "Use this when the goods did not go, or went on the wrong note. It cannot be undone."
              : "This shipment can no longer be cancelled."}
          </DialogDescription>
        </DialogHeader>

        <div className="bg-muted/40 flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
          <Code>{d.despatchNo}</Code>
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{d.customerName}</span>
          <span className="tabular">{formatNumber(d.totalQuantity)}</span>
        </div>

        {allowed ? (
          <>
            {d.delivery !== null && (
              <div
                role="alert"
                className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-lg px-3.5 py-3 text-sm"
              >
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
                <p>
                  <span className="font-medium">
                    {d.delivery.outcome === "refused"
                      ? "The customer refused this shipment."
                      : `${d.delivery.receiverName || "The customer"} ${signedOnScreen(d) ? "signed for" : "received"} this shipment.`}
                  </span>{" "}
                  If the goods did go and some came back, record a return instead.
                </p>
              </div>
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
            <div className="grid gap-2">
              <Label htmlFor="cancel-despatch-reason">Reason</Label>
              <Textarea
                id="cancel-despatch-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Truck did not turn up"
                rows={2}
              />
            </div>
          </>
        ) : (
          <div className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-lg px-3.5 py-3 text-sm">
            <ReceiptTextIcon className="mt-0.5 size-4 shrink-0" />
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
          </div>
        )}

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
            {allowed ? "Keep shipment" : "Back"}
          </Button>
          {allowed && (
            <Button variant="destructive" onClick={confirm} disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Cancel BOL
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
