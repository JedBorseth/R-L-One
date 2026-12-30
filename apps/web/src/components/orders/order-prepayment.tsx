import { useAtomSet } from "@effect/atom-react";
import type { IsoDate, OrderPayment, SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { BanknoteIcon, Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { PriceInput } from "@/components/price-input";
import { ReasonDialog } from "@/components/reason-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatMoneyIn, text, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { despatchKey } from "@/rpc/despatch";
import { recordOrderPaymentAtom, removeOrderPaymentAtom, salesOrdersKey } from "@/rpc/orders";

const keys = [salesOrdersKey, despatchKey];

/** On an order its customer pays for before it ships, until a payment is recorded. */
export function OrderPrepaymentNotice({ order }: { readonly order: SalesOrder }) {
  const mayRecord = useAccess().canCall("recordOrderPayment");
  const [recording, setRecording] = useState(false);
  if (!order.prepayment?.due) return null;
  return (
    <section
      aria-label="Payment before shipping"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
    >
      <div className="flex min-w-0 flex-1 gap-2">
        <BanknoteIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          <span className="font-medium">Waiting for payment.</span> The customer pays for this order
          before it ships: no BOL can be made until the payment is recorded here.
        </p>
      </div>
      {mayRecord && (
        <Button size="sm" onClick={() => setRecording(true)}>
          Record payment
        </Button>
      )}
      <RecordPaymentDialog order={order} open={recording} onOpenChange={setRecording} />
    </section>
  );
}

/** The payments made on an order before it shipped. */
export function OrderPaymentsPanel({ order }: { readonly order: SalesOrder }) {
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const mayRecord = canCall("recordOrderPayment") && order.status !== "cancelled";
  const mayRemove = canCall("removeOrderPayment");
  const remove = useAtomSet(removeOrderPaymentAtom, { mode: "promiseExit" });
  const [recording, setRecording] = useState(false);
  const [removing, setRemoving] = useState<OrderPayment | null>(null);
  const payments = order.prepayment?.payments ?? [];
  if (payments.length === 0) return null;
  const columns: ReadonlyArray<Column<OrderPayment>> = [
    { header: "Received", cell: (p) => formatDate(p.receivedOn) },
    ...(prices
      ? [
          {
            header: "Amount",
            numeric: true,
            cell: (p: OrderPayment) =>
              p.amount === 0 ? "No payment" : formatMoneyIn(p.amount ?? 0, order),
          },
        ]
      : []),
    { header: "Reference", cell: (p) => text(p.reference) },
    { header: "Note", cell: (p) => text(p.note), className: "w-full" },
    {
      header: "Recorded",
      cell: (p) => `${dateTime(p.recordedAt)}${p.recordedBy ? ` by ${p.recordedBy}` : ""}`,
    },
    ...(mayRemove
      ? [
          {
            header: "",
            cell: (p: OrderPayment) => (
              <Button size="sm" variant="outline" onClick={() => setRemoving(p)}>
                Remove
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Paid before shipping"
      description="Payments that let this order ship. QuickBooks keeps the money itself."
      action={
        mayRecord && (
          <Button size="sm" variant="outline" onClick={() => setRecording(true)}>
            Record payment
          </Button>
        )
      }
    >
      <DataTable rows={payments} columns={columns} rowKey={(p) => p.id} empty="No payments." />
      <RecordPaymentDialog order={order} open={recording} onOpenChange={setRecording} />
      <ReasonDialog
        title="Remove this payment?"
        description="For a payment recorded by mistake or returned by the bank. The order's History keeps it. What is left to ship waits for a payment again when no other is recorded."
        label="Why it is removed"
        placeholder="e.g. The cheque was returned"
        missing="Say why the payment is removed."
        action="Remove payment"
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        onSave={async (reason) => {
          if (removing === null) return null;
          const exit = await remove({
            payload: { paymentId: removing.id, reason },
            reactivityKeys: keys,
          });
          if (Exit.isFailure(exit)) return describeExit(exit) ?? "Could not remove it";
          toast.success("Payment removed");
          return null;
        }}
      />
    </Panel>
  );
}

function RecordPaymentDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: SalesOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const record = useAtomSet(recordOrderPaymentAtom, { mode: "promiseExit" });
  const [amount, setAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState<string>(todayIso);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setAmount("");
    setReceivedOn(todayIso());
    setReference("");
    setNote("");
    setError(null);
    onOpenChange(false);
  };
  const run = async () => {
    const paid = Number(amount.trim());
    if (amount.trim() === "" || !Number.isFinite(paid) || paid < 0) {
      return setError("Enter the amount paid, or 0 to let the order ship without a payment.");
    }
    if (paid === 0 && note.trim() === "") {
      return setError("Say in the note why the order ships without a payment.");
    }
    if (receivedOn === "") return setError("Enter the day the payment came in.");
    if (receivedOn > todayIso()) return setError("The day can't be in the future.");
    setBusy(true);
    setError(null);
    const exit = await record({
      payload: {
        orderNo: order.orderNo,
        receivedOn: receivedOn as IsoDate,
        amount: paid,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: keys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? "Could not save it");
    toast.success(`Order ${order.orderNo} can ship`);
    close();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent
        className="sm:max-w-md"
        dirty={amount.trim() !== "" || reference.trim() !== "" || note.trim() !== ""}
      >
        <DialogHeader>
          <DialogTitle>Record a payment on order {order.orderNo}</DialogTitle>
          <DialogDescription>
            Any payment lets the order ship: check it covers what was agreed. It is not posted to
            QuickBooks.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-amount`}>Amount ({order.currencyCode})</FieldLabel>
              <PriceInput
                twin={cadTwin(order)}
                decimals={2}
                id={`${id}-amount`}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-on`}>Received on</FieldLabel>
              <Input
                id={`${id}-on`}
                type="date"
                max={todayIso()}
                value={receivedOn}
                onChange={(e) => setReceivedOn(e.target.value)}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={`${id}-reference`}>Reference (optional)</FieldLabel>
            <Input
              id={`${id}-reference`}
              maxLength={100}
              placeholder="Cheque, transfer or card reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
            <Textarea
              id={`${id}-note`}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <FieldDescription>
              Needed when the amount is 0: why the order ships without a payment.
            </FieldDescription>
          </Field>
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
