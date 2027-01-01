import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { JobCheckFacts, JobReceipt } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { useSure } from "@/components/sure";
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
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { surprising } from "@/lib/surprising";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import { amendJobReceiptAtom, productionKey, reverseJobReceiptAtom } from "@/rpc/production";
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

/**
 * Amend a stock receipt (OrderlineBOX's amend of a BTS booking): the quantity it should have
 * put into stock. Less comes off its pallets from the first on; more goes on its last pallet
 * still in stock. The server refuses when its pallets no longer hold what is to come off.
 */
export function AmendReceiptDialog({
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
          <AmendFields receipt={receipt} woNo={woNo} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Why an amended receipt looks wrong, or null: it would put more into stock than the job has
 * made, or, where what it made can't be read, far more than the receipt had.
 */
export const amendDoubt = (
  receipt: Pick<JobReceipt, "netQuantity" | "quantity">,
  quantity: number,
  facts: Pick<JobCheckFacts, "bookedToStockQty" | "madeQty"> | null,
): string | null => {
  if (quantity <= receipt.netQuantity) return null;
  if (facts === null) {
    return surprising(
      quantity,
      Math.max(receipt.netQuantity, receipt.quantity),
      (n) => `the ${n} booked`,
    );
  }
  const inStock = facts.bookedToStockQty - receipt.netQuantity + quantity;
  return inStock > facts.madeQty
    ? `That makes ${formatInteger(inStock)} in stock from this job, which has made ${formatInteger(facts.madeQty)}.`
    : null;
};

function AmendFields({
  receipt,
  woNo,
  onDone,
}: {
  readonly receipt: JobReceipt;
  readonly woNo: number;
  readonly onDone: () => void;
}) {
  const amend = useAtomSet(amendJobReceiptAtom, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const facts = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(woNo))),
    () => null,
  );
  const sure = useSure();
  const [quantity, setQuantity] = useState(String(receipt.netQuantity));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = Number(quantity);
    if (quantity.trim() === "" || !Number.isInteger(value) || value < 0) {
      setError("Enter the whole number the receipt should have put into stock, 0 or more.");
      return;
    }
    if (value === receipt.netQuantity) {
      setError(`The receipt already put ${formatInteger(value)} into stock.`);
      return;
    }
    if (!reason.trim()) {
      setError("Say why the receipt is amended.");
      return;
    }
    if (!sure.ask(amendDoubt(receipt, value, facts))) return;
    setBusy(true);
    setError(null);
    const exit = await amend({
      payload: { receiptId: receipt.id, quantity: value, reason: reason.trim() },
      reactivityKeys: [productionKey, stockKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    toast.success(
      `Receipt amended from ${formatInteger(receipt.netQuantity)} to ${formatInteger(value)}`,
      { description: `Job ${woNo}` },
    );
    onDone();
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Amend this receipt</DialogTitle>
        <DialogDescription>
          It put {formatInteger(receipt.netQuantity)} into stock. The stock moves with the change:
          less comes off its pallets from the first on, more goes on its last pallet still in stock.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="amend-quantity">Quantity it should be</FieldLabel>
        <Input
          id="amend-quantity"
          autoFocus
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="amend-reason">Reason</FieldLabel>
        <Input
          id="amend-reason"
          placeholder="Miscounted, a pallet was short…"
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
      {sure.notice}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Amend receipt
        </Button>
      </DialogFooter>
    </form>
  );
}
