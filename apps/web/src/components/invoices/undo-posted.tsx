import { useAtomSet } from "@effect/atom-react";
import type { InvoiceSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon, Undo2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { amendmentsKey, calendarKey } from "@/rpc/finance";
import { invoiceKey, invoicesKey, undoInvoicesPostedMutation } from "@/rpc/invoices";
import { typeMeta } from "./invoice-meta";

/** "Undo posting" with a reason, for a sales or a supplier invoice. `undo` returns why it failed. */
export function UndoPostedButton({
  document,
  size = "default",
  undo,
}: {
  /** "invoice 500123", as the dialog names it. */
  readonly document: string;
  readonly size?: "default" | "sm";
  readonly undo: (reason: string) => Promise<string | null>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (reason.trim() === "") {
      setError("Say why the posting is undone.");
      return;
    }
    setBusy(true);
    setError(null);
    const problem = await undo(reason.trim());
    setBusy(false);
    if (problem !== null) {
      setError(problem);
      return;
    }
    toast.success(`Posting of ${document} undone`);
    setReason("");
    setOpen(false);
  };
  return (
    <>
      <Button size={size} variant="outline" onClick={() => setOpen(true)}>
        <Undo2Icon />
        Undo posting
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Undo posting {document}?</DialogTitle>
            <DialogDescription>
              It waits for posting again, and its posting reference is cleared. Nothing changes in
              QuickBooks: if it was keyed there, take it out or correct it there too. Who undid it
              and why is kept in its history.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={id}>Reason</Label>
            <Textarea
              id={id}
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Marked posted by mistake; it is not in QuickBooks"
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
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={run} disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Undo posting
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "Undo posting" on a posted sales invoice or credit note, for staff who may post. */
export function UndoInvoicePosted({
  invoice,
  size = "default",
}: {
  readonly invoice: InvoiceSummary;
  readonly size?: "default" | "sm";
}) {
  const undo = useAtomSet(undoInvoicesPostedMutation, { mode: "promiseExit" });
  const { invoiceNo } = invoice;
  if (!useAccess().canCall("undoInvoicesPosted") || invoice.status !== "posted") return null;
  return (
    <UndoPostedButton
      size={size}
      document={`${typeMeta[invoice.type].label.toLowerCase()} ${invoiceNo}`}
      undo={async (reason) => {
        const exit = await undo({
          payload: { invoiceNos: [invoiceNo], reason },
          reactivityKeys: [
            invoicesKey,
            invoiceKey(invoiceNo),
            amendmentsKey(invoiceNo),
            calendarKey,
          ],
        });
        return Exit.isSuccess(exit) ? null : describeExit(exit);
      }}
    />
  );
}
