import { useAtomSet } from "@effect/atom-react";
import { type IsoDate, type OrderPayment, roundMoney, type SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { BanknoteIcon, Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { moneyIn } from "@/components/money-in";
import { PriceInput } from "@/components/price-input";
import { ReasonDialog } from "@/components/reason-dialog";
import { Refusal } from "@/components/refusal";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatMoneyIn, text, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { despatchKey } from "@/rpc/despatch";
import { recordOrderPaymentAtom, removeOrderPaymentAtom, salesOrdersKey } from "@/rpc/orders";

const keys = [salesOrdersKey, despatchKey];

/** What is still to be paid before the order ships; null when it is nothing or not shown. */
const shortOf = (order: SalesOrder): number | null => {
  const { due = false, asked = null, paid = null } = order.prepayment ?? {};
  return due && asked !== null && paid !== null && asked > paid ? roundMoney(asked - paid) : null;
};

/** On an order its customer pays for before it ships, until a payment is recorded. */
export function OrderPrepaymentNotice({ order }: { readonly order: SalesOrder }) {
  const mayRecord = useAccess().canCall("recordOrderPayment");
  const [recording, setRecording] = useState(false);
  const prepayment = order.prepayment;
  if (!prepayment?.due) return null;
  const partPaid = prepayment.payments.length > 0;
  const short = shortOf(order);
  return (
    <section
      aria-label="Payment before shipping"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
    >
      <div className="flex min-w-0 flex-1 gap-2">
        <BanknoteIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          <span className="font-medium">{partPaid ? "Part paid" : "Waiting for payment"}</span>
          {short === null || prepayment.asked === null || prepayment.paid === null
            ? ". "
            : partPaid
              ? `: ${formatMoneyIn(prepayment.paid, order)} of ${formatMoneyIn(prepayment.asked, order)}, so ${formatMoneyIn(short, order)} is short. `
              : `: ${formatMoneyIn(short, order)} with tax. `}
          The customer pays for this order before it ships: no BOL can be made until{" "}
          {partPaid ? "the rest" : "the payment"} is recorded here.
        </p>
      </div>
      {mayRecord && (
        <Button size="sm" onClick={() => setRecording(true)}>
          Record payment
        </Button>
      )}
      {recording && <RecordPaymentDialog order={order} onClose={() => setRecording(false)} />}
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
              p.amount === 0 ? "No payment" : moneyIn(p.amount ?? 0, order),
          },
        ]
      : []),
    { header: "Reference", cell: (p) => text(p.reference) },
    {
      header: "Note",
      cell: (p) => (
        <>
          {p.releases && <span className="font-medium">Let it ship anyway. </span>}
          {text(p.note)}
        </>
      ),
      className: "w-full",
    },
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
      description="Payments made before the order ships. QuickBooks keeps the money itself."
      action={
        mayRecord && (
          <Button size="sm" variant="outline" onClick={() => setRecording(true)}>
            Record payment
          </Button>
        )
      }
    >
      <DataTable rows={payments} columns={columns} rowKey={(p) => p.id} empty="No payments." />
      {recording && <RecordPaymentDialog order={order} onClose={() => setRecording(false)} />}
      <ReasonDialog
        title="Remove this payment?"
        description="For a payment recorded by mistake or returned by the bank. The order's History keeps it. What is left to ship waits again when the other payments don't cover what was asked."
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
  onClose,
}: {
  readonly order: SalesOrder;
  readonly onClose: () => void;
}) {
  const id = useId();
  const record = useAtomSet(recordOrderPaymentAtom, { mode: "promiseExit" });
  // What it was short on opening: recording the payment must not change the dialog under us.
  const [short] = useState(() => shortOf(order));
  const start = short === null ? "" : short.toFixed(2);
  const [amount, setAmount] = useState(start);
  const [receivedOn, setReceivedOn] = useState<string>(todayIso);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [anyway, setAnyway] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paid = Number(amount.trim() === "" ? Number.NaN : amount.trim());
  const left = short === null || !(paid >= 0) ? null : roundMoney(short - paid);
  /** Less than is due: it stays held unless it is let go. */
  const partOnly = order.prepayment?.due === true && left !== null && left > 0.05;
  const letGo = partOnly && anyway;
  const run = async () => {
    if (!(paid >= 0) || !Number.isFinite(paid)) {
      return setError("Enter the amount paid, or 0 to let the order ship without a payment.");
    }
    if (paid === 0 && partOnly && !anyway) {
      return setError("Enter the amount paid, or tick to let the order ship anyway.");
    }
    if ((paid === 0 || letGo) && note.trim() === "") {
      return setError("Say in the note why the order ships before it is paid.");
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
        ...(letGo ? { shipAnyway: true } : {}),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: keys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? "Could not save it");
    const after = shortOf(exit.value);
    toast.success(
      exit.value.prepayment?.due
        ? `Payment recorded: order ${order.orderNo} still waits`
        : `Order ${order.orderNo} can ship`,
      after === null ? {} : { description: `${formatMoneyIn(after, order)} is still to be paid.` },
    );
    onClose();
  };
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        dirty={amount.trim() !== start || reference.trim() !== "" || note.trim() !== ""}
      >
        <DialogHeader>
          <DialogTitle>Record a payment on order {order.orderNo}</DialogTitle>
          <DialogDescription>
            {short === null
              ? "It is not posted to QuickBooks."
              : `${formatMoneyIn(short, order)} is due before the order ships, tax included. The payment is not posted to QuickBooks.`}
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
              Needed when the order ships before it is all paid: why.
            </FieldDescription>
          </Field>
          {partOnly && (
            <div className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5 text-sm">
              <p>
                {formatMoneyIn(left, order)} is still short, so the order stays held after this.
              </p>
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-anyway`}
                  checked={anyway}
                  onCheckedChange={(next) => setAnyway(next === true)}
                />
                <Label htmlFor={`${id}-anyway`} className="font-normal">
                  Let it ship anyway
                </Label>
              </div>
            </div>
          )}
        </div>
        <Refusal message={error} plain />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            {letGo ? "Record and let it ship" : "Record payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
