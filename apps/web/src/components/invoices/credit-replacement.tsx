import { useAtomSet } from "@effect/atom-react";
import type { InvoiceDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Link2Icon, Loader2Icon } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { invoicesKey, setCreditReplacementMutation } from "@/rpc/invoices";

/** "Replaced by" on a credit note: the invoice raised in place of the one it credits. */
export function CreditReplacementButton({
  invoice,
  size = "default",
}: {
  readonly invoice: InvoiceDetail;
  readonly size?: "default" | "sm";
}) {
  const [open, setOpen] = useState(false);
  const { canCall } = useAccess();
  if (
    invoice.type !== "credit_note" ||
    invoice.status === "void" ||
    !canCall("setCreditReplacement")
  ) {
    return null;
  }
  return (
    <>
      <Button size={size} variant="outline" onClick={() => setOpen(true)}>
        <Link2Icon />
        Replaced by
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          {open && <ReplacementBody invoice={invoice} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReplacementBody({
  invoice,
  onClose,
}: {
  readonly invoice: InvoiceDetail;
  readonly onClose: () => void;
}) {
  const id = useId();
  const save = useAtomSet(setCreditReplacementMutation, { mode: "promiseExit" });
  const current = invoice.replacementInvoiceNo;
  const [number, setNumber] = useState(current === null ? "" : String(current));
  // Told apart from a mistyped number: saving another customer's invoice takes this tick.
  const [otherCustomer, setOtherCustomer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (replacementInvoiceNo: number | null) => {
    if (replacementInvoiceNo !== null && !/^\d+$/.test(number.trim())) {
      setError("Enter the invoice number.");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: {
        creditNoteNo: invoice.invoiceNo,
        replacementInvoiceNo,
        ...(otherCustomer ? { otherCustomer: true } : {}),
      },
      reactivityKeys: [invoicesKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(
      replacementInvoiceNo === null
        ? `Credit note ${invoice.invoiceNo} names no replacement now`
        : `Invoice ${replacementInvoiceNo} replaces what credit note ${invoice.invoiceNo} credits`,
    );
    onClose();
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(Number(number.trim()));
      }}
    >
      <DialogHeader>
        <DialogTitle>Which invoice replaces it?</DialogTitle>
        <DialogDescription>
          {invoice.creditedInvoiceNo === null
            ? "The invoice raised in place of the one credited"
            : `The invoice raised in place of invoice ${invoice.creditedInvoiceNo}`}
          . Each then shows the other. No amount changes.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={id}>Invoice number</Label>
        <Input
          reads="text"
          id={id}
          inputMode="numeric"
          autoComplete="off"
          value={number}
          onChange={(e) => {
            setNumber(e.target.value);
            setError(null);
          }}
        />
      </div>
      <div className="flex items-start gap-2">
        <Checkbox
          id={`${id}-other`}
          checked={otherCustomer}
          onCheckedChange={(checked) => {
            setOtherCustomer(checked === true);
            setError(null);
          }}
          className="mt-0.5"
        />
        <div className="grid gap-0.5">
          <Label htmlFor={`${id}-other`}>The wrong customer was billed</Label>
          <p className="text-muted-foreground text-xs">
            Tick it when the new invoice is for another customer.
          </p>
        </div>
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
        {current !== null && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            onClick={() => void run(null)}
            disabled={busy}
          >
            Take it off
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
