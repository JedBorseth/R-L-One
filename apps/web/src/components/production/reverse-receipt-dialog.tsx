import { useAtomSet } from "@effect/atom-react";
import type { JobReceipt } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatInteger } from "@/lib/format";
import { productionKey, reverseJobReceiptAtom } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";
import { describeFailure } from "./status";

/**
 * Reverse a stock receipt: its stock comes back off the pallets it made. The server refuses
 * once any of them has been despatched, moved or split, and says so here.
 */
export function ReverseReceiptDialog({
  receipt,
  woNo,
  onOpenChange,
}: {
  readonly receipt: JobReceipt | null;
  readonly woNo: number;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={receipt !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        {receipt !== null && (
          <ReverseFields receipt={receipt} woNo={woNo} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReverseFields({
  receipt,
  woNo,
  onDone,
}: {
  readonly receipt: JobReceipt;
  readonly woNo: number;
  readonly onDone: () => void;
}) {
  const reverse = useAtomSet(reverseJobReceiptAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pallets = receipt.palletIds.length;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setError("Say why the receipt is reversed.");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await reverse({
      payload: { receiptId: receipt.id, reason: reason.trim() },
      reactivityKeys: [productionKey, stockKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    toast.success(`Reversed ${formatInteger(receipt.quantity)} off stock`, {
      description: `Job ${woNo}`,
    });
    onDone();
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Reverse this receipt?</DialogTitle>
        <DialogDescription>
          {formatInteger(receipt.quantity)} come back out of stock, off the{" "}
          {pallets === 1 ? "pallet" : `${pallets} pallets`} the receipt made. Only while nothing
          else has happened to {pallets === 1 ? "it" : "them"}.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="reverse-reason">Reason</FieldLabel>
        <Input
          id="reverse-reason"
          autoFocus
          placeholder="Booked to the wrong job, miscounted…"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Keep it
        </Button>
        <Button type="submit" variant="destructive" disabled={busy}>
          Reverse receipt
        </Button>
      </DialogFooter>
    </form>
  );
}
